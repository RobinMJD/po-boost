// The first script of PO Boost's page: the application once the organization settings are known (org.js), else the
// setup that asks for them (views/setup.js). A local copy (loaded unpacked) says so first (1.66, ui/install-mark.js).
import { ORG } from './org.js';
import { markInstall } from './ui/install-mark.js';

await markInstall();
if (ORG) await import('./app.js');
else (await import('./views/setup.js')).renderSetup();
