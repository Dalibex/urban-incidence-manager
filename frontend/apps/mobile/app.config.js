import { existsSync } from 'node:fs';
import { join } from 'node:path';

// The Firebase file of the push notifications is kept out of Git and only the PO has it
// (docs/development.md). Without it the Android build still works, but the phone gets no push.
// JavaScript, not TypeScript: the app's type check has no Node types.
const GOOGLE_SERVICES_FILE = './google-services.json';

export default ({ config, projectRoot }) => ({
  ...config,
  android: {
    ...config.android,
    googleServicesFile: existsSync(join(projectRoot, GOOGLE_SERVICES_FILE))
      ? GOOGLE_SERVICES_FILE
      : undefined,
  },
});
