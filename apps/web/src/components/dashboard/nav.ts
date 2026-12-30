import type { VendorDetailTab } from "./VendorsModule";

export type NavKey =
  | "directory"
  | "overview"
  | "action_centre"
  | "vendors"
  | "profile"
  | "policies"
  | "risks"
  | "network"
  | "threats"
  | "communities"
  | "insights"
  | "settings";

export type NavOptions = {
  nextSelling?: boolean;
  conn?: string | null;
  tab?: VendorDetailTab;
  taskId?: string;
  dirTab?: string;
  openAddVendor?: boolean;
  replace?: boolean;
};

/** Opens a page of the workspace. */
export type Go = (nav: NavKey, opts?: NavOptions) => void;
