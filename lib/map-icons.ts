/**
 * Map icons for place categories. Each category's lucide icon is drawn once
 * into an image (white and dark variants) and added to every map style, so
 * places read as ports, courts, mines or power stations at a glance.
 */
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  Anchor,
  Atom,
  Banknote,
  BrickWall,
  Briefcase,
  Building,
  Building2,
  Camera,
  Castle,
  Church,
  CircleDot,
  Factory,
  Fence,
  Fish,
  Flag,
  Flame,
  FlaskConical,
  Fuel,
  GraduationCap,
  Hospital,
  House,
  Landmark,
  Megaphone,
  Pickaxe,
  Plane,
  RadioTower,
  Route,
  Scale,
  School,
  Shield,
  Siren,
  Star,
  Store,
  Sun,
  TrainFront,
  Trees,
  TriangleAlert,
  Trophy,
  Vote,
  Waves,
  Wheat,
  Wind,
  Zap,
  Droplet,
  Droplets,
  Cylinder,
  Filter,
  Gauge,
  Mountain,
  Recycle,
  UtilityPole,
  type LucideIcon,
} from "lucide-react";
import type { placeCategories } from "./teaching";

type Category = (typeof placeCategories)[number];
export const CATEGORY_ICONS: Record<Category, LucideIcon> = {
  capital: Star,
  city: Building2,
  town: House,
  government: Building,
  parliament: Landmark,
  court: Scale,
  police: Siren,
  military: Shield,
  embassy: Flag,
  border: Fence,
  port: Anchor,
  airport: Plane,
  rail: TrainFront,
  road: Route,
  power: Zap,
  substation: UtilityPole,
  coal: Flame,
  gas: Fuel,
  hydro: Waves,
  nuclear: Atom,
  solar: Sun,
  wind: Wind,
  dam: BrickWall,
  water: Droplets,
  treatment: Filter,
  wastewater: Recycle,
  pump: Gauge,
  storage: Cylinder,
  mine: Pickaxe,
  "oil-gas": Droplet,
  refinery: FlaskConical,
  factory: Factory,
  farm: Wheat,
  fishing: Fish,
  company: Briefcase,
  bank: Banknote,
  market: Store,
  telecoms: RadioTower,
  school: School,
  university: GraduationCap,
  health: Hospital,
  landmark: Castle,
  religious: Church,
  stadium: Trophy,
  tourism: Camera,
  nature: Trees,
  peak: Mountain,
  protest: Megaphone,
  election: Vote,
  disaster: TriangleAlert,
  other: CircleDot,
};
/** Image name for a category's icon; dark glyphs go on light markers. */
export const iconName = (category: string, dark: boolean) =>
  "place-" + category + (dark ? "-dark" : "");

const SIZE = 48;
/** The icon as SVG markup, rendered once outside the page. */
function svgFor(Icon: LucideIcon, color: string) {
  const host = document.createElement("div");
  const root = createRoot(host);
  flushSync(() =>
    root.render(createElement(Icon, { size: SIZE, color, strokeWidth: 2.4 })),
  );
  const markup = host.innerHTML;
  root.unmount();
  return markup;
}
async function draw(svg: string) {
  const image = new Image(SIZE, SIZE);
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0, SIZE, SIZE);
  return ctx.getImageData(0, 0, SIZE, SIZE);
}

let images: Promise<Map<string, ImageData>> | null = null;
/** Every icon image, keyed by `iconName`; built once per page. */
export function placeIconImages() {
  return (images ??= Promise.all(
    Object.entries(CATEGORY_ICONS).flatMap(([category, Icon]) =>
      [false, true].map(async (dark) => {
        try {
          const data = await draw(svgFor(Icon, dark ? "#0b1514" : "#ffffff"));
          return [iconName(category, dark), data] as const;
        } catch {
          return null;
        }
      }),
    ),
  ).then(
    (entries) =>
      new Map(entries.filter((e): e is [string, ImageData] => e !== null)),
  ));
}
/** Icons are drawn at 2x for sharp edges on any screen. */
export const ICON_PIXEL_RATIO = 2;
/** CSS pixels an icon covers at icon-size 1. */
export const ICON_CSS_SIZE = SIZE / ICON_PIXEL_RATIO;
