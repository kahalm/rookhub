import { bootstrapApplication } from '@angular/platform-browser';
import { takeCarriedPreferences } from '@rh/core/moved-preferences';
import { clubhubConfig } from './app/app.config';
import { ClubHubAppComponent } from './app/app.component';

// Umzug auf rookhub.org: mitgebrachte Sprache und Design, bevor Datumsformat und Design feststehen.
takeCarriedPreferences();

bootstrapApplication(ClubHubAppComponent, clubhubConfig)
  .catch((err) => console.error(err));
