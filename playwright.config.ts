import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,

  //Allow independent tests to run concurrently
  fullyParallel: true,
  
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173/', trace: 'retain-on-failure',
    // The first-launch tour has its own spec; every other test starts at setup.
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:4173', localStorage: [{ name: 'pl-tour', value: 'done' }] }] },
  },
  webServer: { command: 'npm run preview', url: 'http://localhost:4173/', reuseExistingServer: !process.env.CI, timeout: 60_000 },
  projects: [
    { 
      name: 'iphone', 
      use: {
        ...devices['iPhone 16 Pro'], 
        browserName: 'webkit', 
      }, 
    },
    { name: 'desktop', 
     use: { 
       viewport: { width: 1280, height: 800 }, 
     },
    },
    // Safari's engine, as on iPhone. Run on your machine: npx playwright install webkit && PW_WEBKIT=1 npm run test:e2e
    //...(process.env.PW_WEBKIT ? [{ name: 'iphone-webkit', use: { ...devices['iPhone 14'] } }] : []),
  ],
});
