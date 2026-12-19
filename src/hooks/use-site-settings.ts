import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";

const CACHED_SITE_LOGO_KEY = "expertsteam.site-logo-url";

function getCachedSiteLogoUrl(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(CACHED_SITE_LOGO_KEY);
    return value && /^https?:\/\//i.test(value) ? value : null;
  } catch {
    return null;
  }
}

export type SiteSettings = {
  id: number;
  site_name: string;
  tagline: string;
  logo_url: string | null;
  logo_scale: number;
  background_image_url: string | null;
  banner_image_url: string | null;
  owner_email: string;
  youtube_url: string;
  instagram_url: string;
  subscription_price: number;
  subscription_quota_bytes: number;
  ai_subscription_price: number;
  ai_subscription_credits: number;
  ai_free_credits: number;
  payout_account: string | null;
  site_branding_settings: Json;
  error_dialog_enabled: boolean;
  navigation_labels: Record<string, string>;
  site_copy: Record<string, string>;
};

export const siteSettingsQuery = {
  queryKey: ["site-settings"],
  staleTime: 5 * 60 * 1000,
  gcTime: 30 * 60 * 1000,
  refetchOnWindowFocus: false,
  queryFn: async () => {
    const { data, error } = await supabase
      .from("public_site_settings")
      .select("id,site_name,tagline,logo_url,owner_email,youtube_url,instagram_url,subscription_price,subscription_quota_bytes,ai_subscription_price,ai_subscription_credits,ai_free_credits,payout_account,site_branding_settings,error_dialog_enabled")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw error;
    const settings = data as SiteSettings | null;
    try {
      if (settings?.logo_url && /^https?:\/\//i.test(settings.logo_url)) {
        window.localStorage.setItem(CACHED_SITE_LOGO_KEY, settings.logo_url);
      } else {
        window.localStorage.removeItem(CACHED_SITE_LOGO_KEY);
      }
    } catch {
      // The live setting still works when browser storage is unavailable.
    }
    return settings;
  },
};

export const adminSiteSettingsQuery = {
  queryKey: ["admin-site-settings"],
  staleTime: 60 * 1000,
  refetchOnWindowFocus: false,
  queryFn: async () => {
    const { data, error } = await supabase
      .from("site_settings")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw error;
    return data as unknown as SiteSettings | null;
  },
};

export function useSiteSettings() {
  const { data } = useQuery(siteSettingsQuery);
  const branding =
    data?.site_branding_settings &&
    typeof data.site_branding_settings === "object" &&
    !Array.isArray(data.site_branding_settings)
      ? (data.site_branding_settings as Record<string, Json>).siteBranding
      : null;
  const brandingRecord =
    branding && typeof branding === "object" && !Array.isArray(branding)
      ? (branding as Record<string, Json>)
      : {};
  const navigationValue =
    data?.site_branding_settings &&
    typeof data.site_branding_settings === "object" &&
    !Array.isArray(data.site_branding_settings)
      ? (data.site_branding_settings as Record<string, Json>).siteNavigation
      : null;
  const copyValue =
    data?.site_branding_settings &&
    typeof data.site_branding_settings === "object" &&
    !Array.isArray(data.site_branding_settings)
      ? (data.site_branding_settings as Record<string, Json>).siteCopy
      : null;
  const navigationLabels =
    navigationValue && typeof navigationValue === "object" && !Array.isArray(navigationValue)
      ? Object.fromEntries(
          Object.entries(navigationValue).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        )
      : {};
  const siteCopy =
    copyValue && typeof copyValue === "object" && !Array.isArray(copyValue)
      ? Object.fromEntries(
          Object.entries(copyValue).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        )
      : {};
  return data
    ? {
        ...data,
        logo_scale: (() => {
          const scale = Number(brandingRecord.logo_scale ?? 100);
          return Number.isFinite(scale) ? Math.min(150, Math.max(50, scale)) : 100;
        })(),
        background_image_url:
          typeof brandingRecord.background_image_url === "string"
            ? brandingRecord.background_image_url
            : null,
        banner_image_url:
          typeof brandingRecord.banner_image_url === "string"
            ? brandingRecord.banner_image_url
            : null,
        navigation_labels: navigationLabels,
        site_copy: siteCopy,
      }
    : {
        id: 1,
        site_name: "ExpertsTeam",
        tagline: "Learn. Code. Play. Create.",
        logo_url: getCachedSiteLogoUrl(),
        logo_scale: 100,
        background_image_url: null,
        banner_image_url: null,
        owner_email: "mucyochristhecla@gmail.com",
        youtube_url: "https://www.youtube.com/@expertchris",
        instagram_url: "https://instagram.com/m_chris_t",
        subscription_price: 1,
        subscription_quota_bytes: 240000000,
        ai_subscription_price: 1,
        ai_subscription_credits: 100000,
        ai_free_credits: 100,
        payout_account: null,
        site_branding_settings: {},
        error_dialog_enabled: true,
        navigation_labels: {},
        site_copy: {},
      };
}
