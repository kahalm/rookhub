import { bootstrapApplication } from '@angular/platform-browser';
import { takeCarriedPreferences } from '@rh/core/moved-preferences';
import { kidhubConfig } from './app/app.config';
import { KidHubAppComponent } from './app/app.component';

// Umzug auf rookhub.org: mitgebrachte Sprache und Design, bevor Datumsformat und Design feststehen.
takeCarriedPreferences();

bootstrapApplication(KidHubAppComponent, kidhubConfig)
  .catch((err) => console.error(err));
