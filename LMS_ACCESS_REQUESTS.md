# LMS access request packet

Fasti should request read-only access to normalize a student's academic data into
the Course Hub. The requested data is limited to courses, sections, assignments,
exams, due dates, grades, weights, and instructor/location metadata when the
provider exposes them.

Do not request or accept a student's school password. Do not ask a student to
paste a long-lived API token into Fasti. Access should be granted through OAuth
or a short-lived, restricted test credential issued by the institution.

## Current state

The local fixture is ready for testing at `http://localhost:5173`. Live LMS sync
is intentionally blocked until provider approval, a Brightspace OAuth app, and
a public HTTPS OAuth callback are configured. The production API currently
returns `provider_setup_required` for live sync. The LMS API routes currently
store connection metadata only; `/sync` returns `lms_adapter_not_available`
even after provider configuration, so no live sync should be advertised yet.

### D2L partner sandbox (provisioned 2026-10-08)

D2L has provisioned a dedicated Fasti Brightspace test site at
`https://fasti.d2l-partners.brightspace.com/`, scheduled for decommission on
2027-04-08. D2L supplied test users for learner, instructor, and administrator
roles. Their shared password is in the D2L email and must stay out of source
control, app configuration, logs, and end-user builds. Do not use these shared
test credentials as a production service account.

The first attempted browser login was rejected as `Invalid Username/Password`.
Verify the credential directly from the original D2L email before inspecting
test courses; do not guess or repeatedly retry it.

D2L's OAuth guide says an administrator must register an OAuth 2.0 app in
Manage Extensibility, then users authorize the app before Fasti can call APIs.
The app needs an exact HTTPS callback and the narrowest available API scopes.
The public callback is not implemented yet, and no OAuth app credentials have
been provisioned. Keep the connector disabled until those prerequisites are
complete. See D2L's [OAuth 2.0 authentication guide](https://community.d2l.com/brightspace/kb/articles/1134-brightspace-api-authentication-guide-oauth-2-0)
and [OAuth scope best practices](https://community.d2l.com/brightspace/kb/articles/1369-brightspace-api-authentication-guide-best-practices).

Recommended first milestone: use a test learner's own consent to read their
enrollments and course work, map it into the existing LMS preview/merge flow,
and verify that every imported item is reviewable before it is saved. Do not
use instructor/admin credentials for learner data or write to Brightspace.

## Requests submitted

- Canvas: request sent to `partners@instructure.com`; awaiting the developer/partner
  response and any test-environment requirements.
- Brightspace: D2L partnership enrollment form submitted on 2026-09-01;
  agreement and sandbox instructions received, and the sandbox was provisioned
  on 2026-10-08. OAuth app registration and callback implementation remain open.
- StudiUM: official support ticket `SOUT-7738` submitted; confirmation and updates
  should arrive at `getfasti.support@gmail.com`.
- Moodle: no generic Moodle-HQ permission request was sent. Moodle access is
  controlled by the specific institution/site administrator. The StudiUM request
  covers the concrete UdeM Moodle-based site; another Moodle deployment still needs
  its hostname and administrator contact.

## Initial institution coverage targets

These are prioritization targets, not promises that the corresponding provider has
approved Fasti. The app must use each institution's exact host and approved OAuth or
Moodle configuration.

### Canada

| Institution | Student-facing platform | Fasti provider |
| --- | --- | --- |
| Universite de Montreal | StudiUM | StudiUM / Moodle |
| Polytechnique Montreal | Moodle | Moodle |
| Ecole de technologie superieure | ENA / Moodle | Moodle |
| Concordia University | Moodle | Moodle |
| McGill University | myCourses / Brightspace | Brightspace |
| University of Waterloo | LEARN / Brightspace | Brightspace |
| University of Toronto | Quercus / Canvas | Canvas |
| University of Ottawa | Brightspace | Brightspace |
| University of British Columbia | Canvas | Canvas |
| McMaster University | Avenue to Learn / Brightspace | Brightspace |
| Queen's University | onQ / Brightspace | Brightspace |

### United States starter set

Prioritize large Canvas deployments such as Michigan, Texas at Austin, Washington,
UC Berkeley, UCLA, Arizona State, Penn State, Ohio State, and Florida; then target
Brightspace deployments such as Purdue and NYU. Blackboard Learn remains a material
U.S. platform, so it is represented as a provider and should be pursued by individual
institution rather than treated as one universal endpoint.

Use the eventual deployed callback URL supplied by the Fasti API deployment in
the provider application. Do not invent or send a localhost callback for a
production registration.

## Request to a Canvas administrator

**Subject:** Request for read-only Canvas OAuth integration for Fasti

Hello,

I am the developer of Fasti, a student planning app. I would like to test a
read-only integration with our institution's Canvas environment so students
can import their own courses, assignments, exams, due dates, and grades into a
personal planner.

Could you let me know whether the institution can approve a Canvas OAuth
developer key for Fasti, preferably first in the Canvas test environment? We
would request only the minimum read scopes needed to read the authenticated
user's courses, assignments, submissions/grades, and calendar or due-date
information. Fasti will never request write access, collect Canvas passwords,
or modify Canvas content.

Once the app's HTTPS callback is ready, I can provide the exact redirect URI,
privacy policy, support contact, data-retention details, and requested scopes.
Could you also provide a test student account or test course containing sample
assignments and grades?

Thank you,
Nathanael Essousse
Fasti

Canvas test environments are institution-scoped. Ask the Canvas administrator
for the school's `.test.instructure.com` URL and a test user; do not assume the
global test hostname is an independently provisioned account.

## Request to a Brightspace administrator or D2L partner contact

**Subject:** Request for Brightspace developer/test access for Fasti

Hello,

I am the developer of Fasti, a student planning app. We are building a
read-only Brightspace integration that lets a student import courses,
assignments, exams, due dates, and grades into a personal planner.

Could you provide access to a Brightspace test/development instance, or connect
me with the appropriate D2L partner contact? We need an OAuth 2.0 application
with the smallest read-only scopes available and a test student account with
sample course activity. Fasti will not request write access, collect school
passwords, or change Brightspace content.

I can provide the deployed HTTPS redirect URI, privacy policy, support contact,
and data-retention/security details as soon as the staging callback is ready.

Thank you,
Nathanael Essousse
Fasti

D2L's current guidance points developers toward an institution's lower
environment or a partner sandbox rather than a universal public sandbox.

## Request to a Moodle site administrator

**Subject:** Request to enable a restricted read-only Moodle web service for Fasti

Hello,

I am the developer of Fasti, a student planning app. I would like to test a
read-only integration with this Moodle site so an authorized student can import
their courses, assignments, exams, due dates, grade items, scores, and weights
into a personal planner.

Could you create a restricted test service for Fasti and enable only the
read-only functions needed for courses, activities, assignments, grade items,
and user enrollment data? A test student account and a small sample course
would be ideal. Please do not provide a site-wide administrator token.

Fasti will use HTTPS, will not collect Moodle passwords, will not write to the
Moodle site, and will store only the normalized academic records needed for the
student's planner. I can provide the deployed API callback and data-retention
details before any live connection is enabled.

Thank you,
Nathanael Essousse
Fasti

## Request to Universite de Montreal for StudiUM

**Subject:** Demande d'acces en lecture seule a StudiUM pour Fasti

Bonjour,

Je developpe Fasti, une application de planification pour etudiants. Nous
souhaitons tester une integration en lecture seule avec StudiUM afin qu'un
etudiant puisse importer ses cours, travaux, examens, dates d'echeance et notes
dans son planificateur personnel.

Pourriez-vous m'indiquer la procedure pour obtenir une autorisation de test ou
un environnement de developpement? Nous demandons uniquement les donnees du
compte de l'etudiant autorise, sans modification de StudiUM, sans mot de passe
transmis a Fasti et sans acces administrateur global. Un compte etudiant de test
et un cours fictif contenant des travaux et des notes seraient suffisants.

Je peux fournir l'URL HTTPS de rappel de l'API, la politique de confidentialite,
les mesures de securite et la duree de conservation des donnees avant
l'activation de toute connexion reelle.

Merci,
Nathanael Essousse
Fasti

Send this through the UdeM TI/StudiUM service channel or to the StudiUM service
owner. StudiUM is Moodle-based, but UdeM still controls whether web services or
OAuth access may be enabled.

## What we need from each provider

- A test hostname or institution hostname.
- A test student account and sample course data.
- OAuth client credentials, or a restricted test service/token for Moodle.
- Approval for the exact HTTPS callback URL.
- Confirmation of allowed read-only scopes/functions.
- The provider's data-retention or review requirements.

After approval, we implement one provider at a time, starting with Canvas or a
controlled Moodle site, verify normalization and merge behavior against the
test course, and only then request production approval.
