import { createElement } from 'react';
import type { CategoryType } from '@/domain/types';
import {
  Car, Coffee, Fuel, Dumbbell, PawPrint, Gamepad2, Music, Pizza, Book, Bike, Baby, Shirt, TrainFront, Phone, Wifi, Scissors, Wrench, ParkingCircle, CircleDot, CirclePlus, Briefcase, Bus, Clock, Film, Gift, GraduationCap, HandCoins,
  HeartPulse, House, Landmark, Laptop, Percent, Plane, Receipt,
  Repeat, ShoppingBag, ShoppingBasket, Sofa, Sparkles, Store, Tag, TrendingUp,
  Utensils, Zap, CreditCard, Droplet, HandHeart, Shield, Users, type LucideIcon,
} from 'lucide-react';
export const icons: Record<string, LucideIcon> = {
  tag: Tag, 'price-tag': Tag, card: CreditCard, water: Droplet, charity: HandHeart, insurance: Shield, family: Users,
  car: Car, coffee: Coffee, fuel: Fuel, fitness: Dumbbell, pets: PawPrint, games: Gamepad2,
  music: Music, pizza: Pizza, books: Book, bike: Bike, baby: Baby, clothes: Shirt, train: TrainFront,
  phone: Phone, internet: Wifi, haircut: Scissors, repairs: Wrench, parking: ParkingCircle,
  'circle-dot': CircleDot, 'circle-plus': CirclePlus,
  'shopping-cart': ShoppingBasket, utensils: Utensils, house: House, zap: Zap, bus: Bus,
  'shopping-bag': ShoppingBag, sofa: Sofa, repeat: Repeat, 'heart-pulse': HeartPulse,
  'graduation-cap': GraduationCap, film: Film, plane: Plane, gift: Gift, sparkles: Sparkles,
  percent: Percent, receipt: Receipt, briefcase: Briefcase, clock: Clock, 'hand-coins': HandCoins,
  laptop: Laptop, store: Store, landmark: Landmark, 'trending-up': TrendingUp,
};
/** Words in a category's name that say which icon it needs. The first match wins, so narrower ones come first. */
const WORDS: [key: string, words: string][] = [
  ['insurance', 'insurance|lic'], ['pets', 'pets?|dogs?|cats?|vet'], ['baby', 'bab(y|ies)|kids?|child(ren)?|child ?care|day ?care|diapers?'],
  ['gift', 'gifts?|presents?|birthdays?|weddings?'], ['charity', 'charity|donations?|zakat|temple|church|mosque'],
  ['house', 'rent|rental|housing|house|home|mortgage|apartment|flat|maintenance'],
  ['card', 'credit cards?|loans?|emis?|debts?'], ['phone', 'phones?|mobiles?|recharge|telephone|cell'], ['internet', 'internet|wi-?fi|broadband'],
  ['water', 'water'], ['zap', 'utilit(y|ies)|electric(ity)?|power|energy|lpg'],
  ['shopping-cart', 'grocer(y|ies)|supermarket|kirana|vegetables?|milk|fruits?'],
  ['coffee', 'coffee|cafe|café|tea|chai'], ['pizza', 'snacks?|fast ?food|take ?(away|out)|swiggy|zomato'],
  ['utensils', 'food|dining|eating( out)?|restaurants?|meals?|lunch|dinner|breakfast|drinks?|alcohol|bar'],
  ['fuel', 'fuel|petrol|diesel|gas(oline)?'], ['parking', 'parking|tolls?'], ['train', 'trains?|metro|railways?|subway'],
  ['bike', 'bikes?|bicycle|cycling'], ['car', 'cars?|vehicles?|taxis?|cabs?|uber|ola|lyft|auto'], ['bus', 'transport(ation)?|transit|bus|commut(e|ing)'],
  ['plane', 'travel(ling|ing)?|trips?|flights?|holidays?|vacations?|hotels?'],
  ['fitness', 'gym|fitness|sports?|exercise|yoga'], ['heart-pulse', 'health(care)?|medical|medicines?|doctors?|hospital|pharmacy|dentist|dental'],
  ['haircut', 'hair(cut)?|salon|barber|parlou?r'], ['sparkles', 'beauty|personal( care)?|cosmetics|self ?care|skin ?care'],
  ['clothes', 'cloth(es|ing)|apparel|fashion|shoes?|laundry'], ['books', 'books?|stationery'], ['graduation-cap', 'education|school|college|university|tuition|courses?'],
  ['music', 'music|concerts?|spotify'], ['games', 'games?|gaming'], ['repeat', 'subscriptions?|memberships?|netflix'],
  ['film', 'entertainment|movies?|films?|cinema|fun|leisure|hobb(y|ies)'],
  ['repairs', 'repairs?|servic(e|ing)|tools?'], ['sofa', 'household|furniture|furnishings?|appliances?'], ['laptop', 'electronics|gadgets?|computers?|software|tech|freelanc(e|ing)'],
  ['percent', 'interest'], ['landmark', 'tax(es)?|bank(ing)?|government'], ['trending-up', 'invest(ments?|ing)?|stocks?|dividends?|mutual funds?|sips?|savings?'],
  ['briefcase', 'salary|work|job|wages?|pay(check|cheque)?|bonus|income|office'], ['store', 'business|sales'],
  ['family', 'family|parents?|friends?'], ['shopping-bag', 'shopping|amazon|flipkart|online'], ['receipt', 'bills?|fees?|charges?|fines?'],
];
const MATCHERS = WORDS.map(([key, words]) => [key, new RegExp(`(^|[^\\p{L}])(${words})(?=$|[^\\p{L}])`, 'iu')] as const);

/**
 * The icon key to show. Categories brought in from another app, and ones added while typing an entry, have only the
 * plain tag, so theirs is read from the name: Rent gets a house. An icon somebody picked is never changed
 * (picking the tag saves 'price-tag').
 */
export function categoryIconKey(c: { name: string; type: CategoryType; iconKey: string }): string {
  if (c.iconKey !== 'tag') return c.iconKey;
  const key = MATCHERS.find(([, words]) => words.test(c.name))?.[0];
  return key === 'percent' && c.type === 'income' ? 'landmark' : key ?? 'tag';
}

/** The icon for a category's icon key, or a tag when it has none. */
export function categoryIcon(key?: string | null): LucideIcon {
  return key && Object.hasOwn(icons, key) ? icons[key]! : Tag;
}

export function CategoryGlyph({ iconKey, className = 'size-5' }: { iconKey: string; className?: string }) {
  return createElement(categoryIcon(iconKey), { className, 'aria-hidden': true });
}
