import { useSyncExternalStore } from 'react';

const key = 'pl-second-tab';
function subscribe(refresh: () => void) {
  window.addEventListener(key,refresh);
  return () => window.removeEventListener(key,refresh);
}
function read() {
  try { return localStorage.getItem(key) || '/transactions'; }
  catch { return '/transactions'; }
}
export function useSecondTab() {
  return useSyncExternalStore(subscribe,read);
}
export function chooseSecondTab(path:string) {
  localStorage.setItem(key,path);
  window.dispatchEvent(new Event(key));
}
