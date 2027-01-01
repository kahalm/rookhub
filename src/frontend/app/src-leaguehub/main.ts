import { bootstrapApplication } from '@angular/platform-browser';
import { takeCarriedPreferences } from '@rh/core/moved-preferences';
import { leaguehubConfig } from './app/app.config';
import { LeagueHubAppComponent } from './app/app.component';

// Umzug auf rookhub.org: mitgebrachte Sprache und Design, bevor Datumsformat und Design feststehen.
takeCarriedPreferences();

bootstrapApplication(LeagueHubAppComponent, leaguehubConfig)
  .catch((err) => console.error(err));
