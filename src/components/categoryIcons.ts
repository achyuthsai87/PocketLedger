import { createElement } from 'react';
import {
  Car, Coffee, Fuel, Dumbbell, PawPrint, Gamepad2, Music, Pizza, Book, Bike, Baby, Shirt, TrainFront, Phone, Wifi, Scissors, Wrench, ParkingCircle, CircleDot, CirclePlus, Briefcase, Bus, Clock, Film, Gift, GraduationCap, HandCoins,
  HeartPulse, House, Landmark, Laptop, Percent, Plane, Receipt,
  Repeat, ShoppingBag, ShoppingBasket, Sofa, Sparkles, Store, Tag, TrendingUp,
  Utensils, Zap, type LucideIcon,
} from 'lucide-react';
export const icons: Record<string, LucideIcon> = {
  tag: Tag, car: Car, coffee: Coffee, fuel: Fuel, fitness: Dumbbell, pets: PawPrint, games: Gamepad2,
  music: Music, pizza: Pizza, books: Book, bike: Bike, baby: Baby, clothes: Shirt, train: TrainFront,
  phone: Phone, internet: Wifi, haircut: Scissors, repairs: Wrench, parking: ParkingCircle,
  'circle-dot': CircleDot, 'circle-plus': CirclePlus,
  'shopping-cart': ShoppingBasket, utensils: Utensils, house: House, zap: Zap, bus: Bus,
  'shopping-bag': ShoppingBag, sofa: Sofa, repeat: Repeat, 'heart-pulse': HeartPulse,
  'graduation-cap': GraduationCap, film: Film, plane: Plane, gift: Gift, sparkles: Sparkles,
  percent: Percent, receipt: Receipt, briefcase: Briefcase, clock: Clock, 'hand-coins': HandCoins,
  laptop: Laptop, store: Store, landmark: Landmark, 'trending-up': TrendingUp,
};
/** The icon for a category's icon key, or a tag when it has none. */
export function categoryIcon(key?: string | null): LucideIcon {
  return key && Object.hasOwn(icons, key) ? icons[key]! : Tag;
}

export function CategoryGlyph({ iconKey, className = 'size-5' }: { iconKey: string; className?: string }) {
  return createElement(categoryIcon(iconKey), { className, 'aria-hidden': true });
}
