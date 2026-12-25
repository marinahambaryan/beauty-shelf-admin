export type SubmissionStatus = "pending" | "approved" | "rejected";
export type CatalogStatus = "active" | "archived";
export type Page<T> = { total: number; rows: T[] };

export type Overview = { pending: number; products: number; people: number };

export type SubmissionRow = {
  id: string;
  brand_name: string;
  name: string;
  category: string;
  variant_label: string | null;
  image_path: string | null;
  note: string | null;
  status: SubmissionStatus;
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
  product_id: string | null;
  submitted_by: string;
  /** Set when the product was added from a shop link. */
  source_url: string | null;
  page_image_urls: string[] | null;
  barcode: string | null;
  /** They agreed their own photo may become the catalogue photo (D70). */
  /** Their answer to sharing their photo: yes, no, or null if they were never asked (D70). */
  photo_shared?: boolean | null;
  /** The photo was found online or on a shop's page, not taken by them: the catalogue's to use (D87). */
  photo_from_shop?: boolean;
};

export type SimilarProduct = {
  id: string;
  name: string;
  brand_name: string;
  category: string;
  image_url: string | null;
  catalog_status: CatalogStatus;
  variants: { id: string; label: string | null; is_default: boolean }[];
};

export type Submission = SubmissionRow & {
  submitter_id: string;
  reviewer: string | null;
  product_name: string | null;
  similar: SimilarProduct[];
};

export type ProductRow = {
  id: string;
  name: string;
  brand_name: string;
  category: string;
  image_url: string | null;
  catalog_status: CatalogStatus;
  /** False: only the people who added it see it (D105). */
  is_public?: boolean;
  variant_count: number;
};

export type Variant = {
  id: string;
  label: string | null;
  shade_name: string | null;
  size_label: string | null;
  barcode: string | null;
  is_default: boolean;
  in_libraries: number;
  /** Its own photo (D91); the product's photo stands for it when null. */
  image_url: string | null;
};

export type Product = {
  id: string;
  name: string;
  brand_name: string;
  category: string;
  description: string | null;
  image_url: string | null;
  image_credit: string | null;
  image_needs_review: boolean;
  source_url: string | null;
  catalog_status: CatalogStatus;
  /** Names search also finds it by: its name in another script, an older name (D103). */
  other_names?: string[];
  variants: Variant[];
  links: ProductLink[];
  /** The 3D model shown in the app (D99), if one is in use. */
  model_id?: string | null;
  model_url?: string | null;
};

/** A version of a product's 3D model (D99). */
export type ProductModel = {
  id: string;
  product_id: string;
  version: number;
  shape: "tube" | "round" | "flat";
  path: string;
  width_mm: number;
  height_mm: number;
  thickness: number;
  volume_ml: number | null;
  holds: boolean;
  bytes: number;
  triangles: number;
  created_at: string;
};

export type ProductLink = { id: string; url: string; shop: string };

export type Brand = { id: string; name: string; product_count: number };

export type UserRow = {
  id: string;
  email: string;
  created_at: string;
  last_sign_in_at: string | null;
  is_suspended: boolean;
  is_admin: boolean;
  library_count: number;
};

export type User = UserRow & {
  is_self: boolean;
  /** Missing until the database's admin_get_user returns it. */
  display_name?: string | null;
  shelf_count: number;
  submissions: {
    id: string;
    name: string;
    brand_name: string;
    status: SubmissionStatus;
    created_at: string;
  }[];
};

export type Activity = {
  id: string;
  action: string;
  target_type: string;
  target_id: string | null;
  summary: string;
  created_at: string;
  actor: string | null;
};

/** A rating or review, as admin_list_reviews returns it, with who wrote it (D101). */
export type Review = {
  id: string;
  product_id: string;
  product_name: string;
  rating: number;
  /** Null for a stars-only rating. */
  body: string | null;
  updated_at: string;
  user_id: string;
  /** The name their reviews show; null if they never set one. */
  author_name: string | null;
  author_email: string | null;
  /** How many products this person has rated. */
  author_ratings: number;
  /** This product in their library: Have, Empties, only Want, or not there. */
  has_it: "owned" | "finished" | "wishlist" | null;
};

/** A photo someone sent of a product that went into the catalogue (admin_list_product_photos). */
export type SentPhoto = {
  submission_id: string;
  image_path: string;
  submitted_by: string;
  photo_shared: boolean | null;
  photo_from_shop: boolean;
  reviewed_at: string | null;
  /** The shade or size it was added with (D91). */
  variant_id: string | null;
  variant_label: string | null;
};

/** A product someone added straight to the catalogue (D81), for "Recently added". */
export type RecentlyAdded = {
  submission_id: string;
  product_id: string;
  brand_name: string;
  name: string;
  category: string;
  variant_label: string | null;
  image_url: string | null;
  catalog_status: "active" | "archived";
  /** False when it joined a product that was already there (a new shade or size, or the same one). */
  new_product: boolean;
  created_at: string;
  added_by: string | null;
  /** They agreed their own photo may be used: offered on the product page. */
  has_their_photo: boolean;
  open_reports: number;
  /** An older product of the same brand with a close name. */
  duplicate_id: string | null;
  duplicate_name: string | null;
  /** Added with only a product type for a name ("toner"), and not renamed since (D82). */
  short_name: boolean;
};

export type ReportReason = "wrong_photo" | "wrong_details" | "duplicate" | "other";

/** Any catalogue product with open reports, not only ones people added (admin_reported_products, D123). */
export type ReportedProduct = {
  product_id: string;
  brand_name: string;
  name: string;
  category: string;
  image_url: string | null;
  catalog_status: CatalogStatus;
  /** One entry per open report, so the same reason can repeat. */
  reasons: ReportReason[];
  last_reported_at: string;
};

/** A catalogue product without a photo that an add brought one for (admin_products_missing_photo). */
export type MissingPhoto = { product_id: string; name: string; submission_id: string; image_path: string; photo_from_shop: boolean };

/** A product someone added that only the people who have it can see (admin_private_products, D88). */
export type PrivateProduct = {
  product_id: string;
  name: string;
  brand_name: string;
  category: string;
  image_url: string | null;
  image_needs_review: boolean;
  created_at: string;
  /** How many people have it. */
  owners: number;
  added_by: string | null;
  variants: string | null;
  shops: string | null;
  short_name: boolean;
  /** Its photo they sent (found online, or their own shared one) is waiting on the product page. */
  has_sent_photo: boolean | null;
  duplicate_id: string | null;
  duplicate_name: string | null;
  duplicate_image: string | null;
  kept_private_at: string | null;
  kept_private_note: string | null;
  /** Since it was kept private: */
  more_owners: number;
  name_changed: boolean;
  photo_added: boolean;
  /** Why "Add from the web" held it for a look (D93). */
  review_note: string | null;
};
