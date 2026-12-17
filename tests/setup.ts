import { clearSessionState } from '@/app/sessionState';
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup, configure } from '@testing-library/react';

// CI machines are slower than a laptop: give screens a few seconds to settle before a query gives up.
configure({ asyncUtilTimeout: 5000 });

afterEach(() => { cleanup(); clearSessionState(); });
