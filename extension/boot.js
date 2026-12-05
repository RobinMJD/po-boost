// The first script of PO Boost's page: the application once the organization settings are known (org.js), else the
// setup that asks for them (views/setup.js).
import { ORG } from './org.js';

if (ORG) await import('./app.js');
else (await import('./views/setup.js')).renderSetup();
