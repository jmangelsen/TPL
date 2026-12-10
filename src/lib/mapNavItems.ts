import { Map, Server, Droplets, Globe, Activity, BookOpen, type LucideIcon } from 'lucide-react';

export interface MapNavItem {
  label: string;
  icon: LucideIcon;
  href: string;
}

export const MAP_NAV_ITEMS: MapNavItem[] = [
  { label: 'Map',          icon: Map,      href: '/map' },
  { label: 'Data Centers', icon: Server,   href: '/ground-truth/map' },
  { label: 'Water',        icon: Droplets, href: '/ground-truth/water-stress' },
  { label: 'Ground Truth', icon: Globe,    href: '/ground-truth' },
  { label: 'Constraints',  icon: Activity, href: '/constraint-atlas' },
  { label: 'Research',     icon: BookOpen, href: '/research' },
];
