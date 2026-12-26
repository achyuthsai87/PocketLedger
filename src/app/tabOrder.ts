import { useSyncExternalStore } from 'react';

const key = 'pl-second-tab';
function subscribe(refresh: () => void) {
  window.addEventListener(key,refresh);
  return () => window.removeEventListener(key,refresh);
}
export const tabOrders = [
  ['/transactions','/analytics','/budget'], ['/transactions','/budget','/analytics'],
  ['/budget','/transactions','/analytics'], ['/budget','/analytics','/transactions'],
  ['/analytics','/transactions','/budget'], ['/analytics','/budget','/transactions'],
];

function read() {
  try { return localStorage.getItem(key) || '/transactions'; }
  catch { return '/transactions'; }
}
export function useTabOrder() {
  const value = useSyncExternalStore(subscribe,read);
  // Earlier versions saved only the destination next to Home.
  return tabOrders.find(order => order.join(',') === value || order[0] === value) ?? tabOrders[0]!;

}
export function chooseTabOrder(path:string) {
  localStorage.setItem(key,path);
  window.dispatchEvent(new Event(key));
}
