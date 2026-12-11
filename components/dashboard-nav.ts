import {
  ActionsIcon,
  AdsIcon,
  BrandsIcon,
  CalendarIcon,
  CaptureIcon,
  ContentIcon,
  OpportunitiesIcon,
  OverviewIcon,
  SalesIcon,
  SearchIcon,
  SettingsIcon,
  WeekIcon,
} from "@/components/nav-icons";
import type { ComponentType, SVGProps } from "react";

export type NavItem = {
  label: string;
  href?: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  enabled: boolean;
};

export const navigation = {
  overview: { label: "Overview", href: "/dashboard", icon: OverviewIcon, enabled: true },
  marketing: [
    { label: "Growth Week", href: "/dashboard/growth-week", icon: WeekIcon, enabled: true },
    { label: "Capture", href: "/dashboard/capture", icon: CaptureIcon, enabled: true },
    { label: "Opportunities", href: "/dashboard/opportunities", icon: OpportunitiesIcon, enabled: true },
    { label: "Actions", href: "/dashboard/actions", icon: ActionsIcon, enabled: true },
    { label: "Content", href: "/dashboard/content", icon: ContentIcon, enabled: true },
    { label: "Search", href: "/dashboard/search", icon: SearchIcon, enabled: true },
    { label: "Ads", href: "/dashboard/ads", icon: AdsIcon, enabled: true },
    { label: "Calendar", href: "/dashboard/calendar", icon: CalendarIcon, enabled: true },
  ],
  sales: { label: "Sales", href: "/dashboard/sales", icon: SalesIcon, enabled: true },
  billing: { label: "Facturation", href: "/dashboard/billing", icon: ContentIcon, enabled: true },
  brands: { label: "Brands", href: "/dashboard/brands", icon: BrandsIcon, enabled: true },
  account: { label: "Mon compte", href: "/dashboard/account", icon: SettingsIcon, enabled: true },
  admin: { label: "Admin", href: "/dashboard/admin", icon: SettingsIcon, enabled: true },
};
