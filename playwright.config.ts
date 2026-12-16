import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,

  //Allow independent tests to run concurrently
  fullyParallel: true,
  
  workers: process.env.CI ? 2 : undefined,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:4173/', trace: 'retain-on-failure' },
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
