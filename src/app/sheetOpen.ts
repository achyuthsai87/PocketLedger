import { createContext } from 'react';

/** False while a sheet plays its exit animation before it unmounts. */
export const SheetOpen = createContext(true);
