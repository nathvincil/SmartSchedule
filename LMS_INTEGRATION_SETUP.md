# School platform integrations

Fasti's school integration surface is read-only. It is designed to import courses,
assignments, due dates, submissions, and grades into the existing Course Hub without
asking a student for a school password.

## Provider setup

### Canvas

Canvas uses OAuth. The Canvas institution must approve or install a developer key for
Fasti, with the production callback URL configured on the API service. The API then
stores the OAuth refresh material server-side and calls the Canvas REST API for the
signed-in user.

References:

- https://canvas.instructure.com/doc/api/file.oauth.html
- https://canvas.instructure.com/doc/api/

### Brightspace

Brightspace access is institution-hosted. Each school domain needs a registered OAuth
application and the production callback URL. Fasti must use the institution's exact
Brightspace host; there is no single universal student endpoint.

References:

- https://community.d2l.com/brightspace/kb/articles/1134-brightspace-api-authentication-guide-oauth-2-0

### Blackboard Learn

Blackboard Learn is included for U.S. coverage, but it is also institution-hosted.
Each school must approve the REST/OAuth application and provide its exact Learn host,
callback URL, and read-only scopes. There is no universal Blackboard student endpoint,
so Blackboard targets must be onboarded school by school.

Reference:

- https://developer.blackboard.com/portal/displayApi

### Moodle

Moodle needs an administrator to enable web services, REST, the required functions,
and a token or approved OAuth flow for the site. A generic Moodle connection cannot be
made reliable by scraping HTML pages.

References:

- https://docs.moodle.org/dev/Web_services_API
- https://docs.moodle.org/501/en/Using_web_services

### StudiUM

StudiUM is Universite de Montreal's Moodle-based learning environment, so it uses the
Moodle path rather than a fourth protocol. Its preset URL is:

`https://studium.umontreal.ca`

UdeM still needs to approve and enable the web-service integration before a live sync
can be activated.

Reference:

- https://ti.umontreal.ca/offre-de-services/services-par-categorie/enseignement-et-recherche/studium/

## Initial institution coverage

The connection flow includes presets for these high-value starting points. A preset
selects the likely provider and known host where it is publicly verified; it does not
mean Fasti has approval or live access yet.

Canada:

- Moodle: Universite de Montreal (StudiUM), Polytechnique Montreal, Ecole de technologie superieure (ENA), Concordia, York (eClass).
- Brightspace: McGill, Waterloo (LEARN), uOttawa, Calgary, Dalhousie, McMaster, Queen's.
- Canvas: University of Toronto (Quercus), UBC, Alberta, SFU.

United States:

- Canvas: Michigan, UT Austin, Washington, UC Berkeley, UCLA, Arizona State, Penn State, Ohio State (CarmenCanvas), Florida, Harvard, Stanford, MIT, Yale.
- Brightspace: Purdue, NYU.
- Blackboard Learn: institution-specific starter target for school-by-school onboarding.

This prioritizes the major LMS protocols first: Canvas, Brightspace, Blackboard Learn,
and Moodle. The list can expand without changing the normalized Course Hub data model.

## Security requirements before live sync

- Never collect a school password in Fasti.
- Keep provider secrets and refresh tokens on the API service only.
- Encrypt stored provider credentials and rotate the encryption key through the
  deployment secret manager.
- Request the smallest read-only scopes available.
- Show the last sync time and provider error instead of presenting partial data as
  complete.

The current app and API intentionally stop at `needs_setup` until these provider
credentials and institution approvals are configured.
