"use client";

import { useEffect, useRef, useState } from "react";
import type { BufferGeometry, Mesh, Object3D, Vector3 } from "three";
import type { ModelPlan } from "@/lib/model-shape";
import { slicePoints } from "@/lib/model-shape";

type View = "front" | "side" | "back" | "turn";
const VIEWS: { value: View; label: string }[] = [
  { value: "front", label: "Front" },
  { value: "side", label: "Side" },
  { value: "back", label: "Back" },
  { value: "turn", label: "Turn" },
];

type Three = typeof import("three");

/** A pale draft of the planned shape, so changes show before the model is made. */
function draftGroup(THREE: Three, plan: ModelPlan) {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({ color: 0xf4f4f2, roughness: 0.6, transparent: true, opacity: 0.55 });
  const m = 0.001;
  for (const part of plan.parts) {
    let geometry: BufferGeometry;
    if (part.kind === "cylinder") {
      geometry = new THREE.CylinderGeometry(part.r * m, part.r * m, part.h * m, 48);
      geometry.translate(0, (part.z0 + part.h / 2) * m, 0);
    } else if (part.kind === "box") {
      geometry = new THREE.BoxGeometry(part.w * m, part.h * m, part.d * m);
      geometry.translate(0, (part.z0 + part.h / 2) * m, 0);
    } else {
      const N = 48, pos: number[] = [], idx: number[] = [];
      for (const s of part.slices) for (const [x, y] of slicePoints(part.kind, s.a, s.b, N)) pos.push(x * m, s.z * m, y * m);
      for (let s = 0; s < part.slices.length - 1; s++) {
        for (let i = 0; i < N; i++) {
          const a = s * N + i, b = s * N + ((i + 1) % N);
          idx.push(a, a + N, b, b, a + N, b + N);
        }
      }
      geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geometry.setIndex(idx);
      geometry.computeVertexNormals();
    }
    group.add(new THREE.Mesh(geometry, material));
  }
  return group;
}

/**
 * The model on a glass shelf, to turn around: a made version (its .glb, exactly as the app gets
 * it) or the draft of what Make would build.
 */
export function ModelStage({ plan, url, note }: { plan: ModelPlan | null; url: string | null; note: string }) {
  const box = useRef<HTMLDivElement>(null);
  const api = useRef<{ show: (plan: ModelPlan | null, url: string | null) => void; view: (v: View) => void } | null>(null);
  const [view, setView] = useState<View>("front");
  const [failed, setFailed] = useState(false);
  const latest = useRef({ plan, url });
  useEffect(() => {
    latest.current = { plan, url };
  }, [plan, url]);

  useEffect(() => {
    let stopped = false;
    let cleanup = () => {};
    (async () => {
      const THREE = await import("three");
      const { OrbitControls } = await import("three/addons/controls/OrbitControls.js");
      const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
      const { RoomEnvironment } = await import("three/addons/environments/RoomEnvironment.js");
      const el = box.current;
      if (stopped || !el) return;

      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      el.prepend(renderer.domElement);
      const scene = new THREE.Scene();
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environmentIntensity = 0.7;
      const camera = new THREE.PerspectiveCamera(30, 1, 0.01, 10);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.maxPolarAngle = Math.PI * 0.62;
      const key = new THREE.DirectionalLight(0xffffff, 1.6);
      key.position.set(0.25, 0.5, 0.4);
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      Object.assign(key.shadow.camera, { left: -0.25, right: 0.25, top: 0.3, bottom: -0.1, near: 0.1, far: 1.5 });
      key.shadow.radius = 6;
      scene.add(key);
      // The glass shelf, as on the app's shelves.
      const shelf = new THREE.Mesh(
        new THREE.BoxGeometry(0.5, 0.005, 0.14),
        new THREE.MeshPhysicalMaterial({ color: 0xdfe7ee, roughness: 0.12, transparent: true, opacity: 0.55, clearcoat: 1 }),
      );
      shelf.position.y = -0.0026;
      scene.add(shelf);
      const edge = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.005, 0.001), new THREE.MeshBasicMaterial({ color: 0xc9d7e6 }));
      edge.position.set(0, -0.0026, 0.07);
      scene.add(edge);
      const catcher = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.14), new THREE.ShadowMaterial({ opacity: 0.12 }));
      catcher.rotation.x = -Math.PI / 2;
      catcher.position.y = 0.0002;
      catcher.receiveShadow = true;
      scene.add(catcher);

      let shown: Object3D | null = null;
      let height = 0.12;
      let wanted = 0;
      const loader = new GLTFLoader();
      const frame = () => {
        const d = Math.max(0.28, height * 3.1);
        controls.target.set(0, height / 2, 0);
        controls.minDistance = d * 0.4;
        controls.maxDistance = d * 2.2;
        return d;
      };
      const place = (object: Object3D) => {
        if (shown) scene.remove(shown);
        shown = object;
        object.traverse((o) => {
          if ((o as Mesh).isMesh) o.castShadow = true;
        });
        scene.add(object);
        const size = new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3());
        height = size.y || 0.12;
        frame();
      };
      const show = (p: ModelPlan | null, u: string | null) => {
        const ticket = ++wanted;
        setFailed(false);
        if (u) {
          loader.load(
            u,
            (gltf) => { if (ticket === wanted && !stopped) place(gltf.scene); },
            undefined,
            () => { if (ticket === wanted) setFailed(true); },
          );
        } else if (p) {
          place(draftGroup(THREE, p));
        } else if (shown) {
          scene.remove(shown);
          shown = null;
        }
      };

      let anim: { from: Vector3; to: Vector3; t0: number; dur: number } | null = null;
      const turnTo = (v: View) => {
        controls.autoRotate = v === "turn";
        controls.autoRotateSpeed = 2.2;
        if (v === "turn") return;
        const d = frame();
        const y = height * 0.55;
        const to = v === "front" ? new THREE.Vector3(0, y, d) : v === "side" ? new THREE.Vector3(d, y, 0.001) : new THREE.Vector3(0, y, -d);
        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        anim = { from: camera.position.clone(), to, t0: performance.now(), dur: still ? 1 : 650 };
      };

      const resize = () => {
        const w = el.clientWidth, h = el.clientHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      const watch = new ResizeObserver(resize);
      watch.observe(el);
      resize();
      camera.position.set(0.12, 0.09, 0.36);
      renderer.setAnimationLoop((t) => {
        if (anim) {
          let k = Math.min(1, (t - anim.t0) / anim.dur);
          k = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
          const a = new THREE.Spherical().setFromVector3(anim.from.clone().sub(controls.target));
          const b = new THREE.Spherical().setFromVector3(anim.to.clone().sub(controls.target));
          let dt = b.theta - a.theta;
          if (dt > Math.PI) dt -= 2 * Math.PI;
          if (dt < -Math.PI) dt += 2 * Math.PI;
          camera.position
            .setFromSpherical(new THREE.Spherical(a.radius + (b.radius - a.radius) * k, a.phi + (b.phi - a.phi) * k, a.theta + dt * k))
            .add(controls.target);
          if (k >= 1) anim = null;
        }
        controls.update();
        renderer.render(scene, camera);
      });

      api.current = { show, view: turnTo };
      show(latest.current.plan, latest.current.url);
      turnTo("front");
      cleanup = () => {
        renderer.setAnimationLoop(null);
        watch.disconnect();
        controls.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    })();
    return () => {
      stopped = true;
      api.current = null;
      cleanup();
    };
  }, []);

  useEffect(() => {
    api.current?.show(plan, url);
  }, [plan, url]);

  return (
    <div className="model-stage" ref={box}>
      <span className="model-note">{failed ? "This version couldn’t be loaded. Try again in a moment." : note}</span>
      <div className="model-views" role="group" aria-label="View">
        {VIEWS.map((v) => (
          <button
            key={v.value}
            type="button"
            aria-pressed={view === v.value}
            onClick={() => {
              setView(v.value);
              api.current?.view(v.value);
            }}
          >
            {v.label}
          </button>
        ))}
      </div>
    </div>
  );
}
