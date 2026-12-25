import { useAuth } from "../lib/auth";
import { SitePortalFullApp } from "./SitePortalFull";
import { SitePortalLiteApp } from "./SitePortalLite";

export function SitePortalApp() {
  const { uiMode } = useAuth();
  return uiMode === "full" ? <SitePortalFullApp /> : <SitePortalLiteApp />;
}
