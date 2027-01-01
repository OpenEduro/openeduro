# 0059 — Google Calendar, Meet and Zoom for bookings

- Status: Accepted
- Date: 2027-01-01
- Amends: 0058 (its places and its second pull request)

## Context

ADR 0058 left two places for meetings open: Google Meet and Zoom, each with a link of its own per meeting, and the busy times of the creator's Google calendar. Both services are outside our control. They can be slow, be down, or lose the creator's permission at any moment, and a client must still be able to book.

## Decision

The developer approved the scope as D7, D8 and D10 of the bookings plan on 2027-01-01.

**Google is an app of the installation.** Whoever runs the installation creates one Google app and puts its keys in `GOOGLE_CALENDAR_CLIENT_ID` and `GOOGLE_CALENDAR_CLIENT_SECRET`. They are apart from the sign-in's keys, because they ask for more. Without them the rest of bookings works, and "Integracje" says that Google is not set up. The creator gives the permission on Google's own screen (authorization code with PKCE and a state kept in a cookie of that browser). We ask for the email address, busy times, and events in calendars the creator owns; never for reading the events' content.

**Zoom is an app of the creator.** The creator makes a Server-to-Server OAuth app in their own Zoom account and pastes three keys. They are checked with Zoom before they are saved. An app of ours would need Zoom's review before anybody else could use it.

**Keys are sealed.** The refresh token and the Zoom keys are encrypted with `ENCRYPTION_KEY`, bound to the platform and the service, and never go back to the browser.

**Busy times are read, not copied.** Before free times are shown, the primary calendar's busy times for the whole booking horizon are read again if they are older than 60 seconds, or 10 seconds when somebody books. Only the last reading is kept: starts and ends, without titles. No transaction of a page or a booking is open while Google answers. The job that follows a meeting keeps its own open, but locks neither the calendar nor the meeting until the answers are in, so nobody waits for it.

**A service never stops a booking.** The meeting is certain first; a job then adds it to the calendar and asks for its link. When a service does not answer, the last known busy times stand and the job tries again after 30 seconds, 1, 5 and 15 minutes, then every hour. The confirmation waits for the link for about 30 seconds and then goes out without it; the link follows in an email of its own. The creator sees "Brak linku" at the meeting and a warning in "Integracje". When the permission is gone, nothing is tried until the creator connects again, and then the upcoming meetings catch up.

**Every change reaches the services.** Moving, cancelling, a new client's name after an account is deleted, and a new place of the type do too. An event has an id made from the meeting's, so a repeated job never adds it twice.

**A service in use stays.** Google or Zoom cannot be disconnected while a meeting type has its place; the creator changes the type first.

**What leaves the platform.** Google gets the meeting's name with the client's name, the time and a link to the panel. Zoom gets the meeting's name and time. Neither gets the client's email or answer, and neither sends its own invitations.

## Alternatives considered

- **Google's push notifications about changes in the calendar.** Busy times would be known at once, but they need a public address, a channel renewed every few days and a webhook of their own. Reading before a booking gives the same safety with less.
- **The sign-in's Google keys.** One app fewer to set up, but everybody who signs in with Google would depend on an app whose review covers calendars.
- **Asking for the link while the client waits.** The confirmation would be complete at once, but a slow service would hold the booking, or lose it.
- **A Zoom app of the installation.** One click for the creator, but Zoom reviews such an app before other accounts can add it.

## Consequences

- Until Google verifies the installation's app, creators see a warning about an unverified app and at most 100 people can connect. OpenEduro Cloud needs the verification; an installation for one creator does not.
- An app left in the status "Testing" loses its permissions after 7 days. The guide says to publish it: `docs/integrations/google-zoom.md`.
- Only the primary calendar closes times. All-day events close the day only when they are marked as busy.
- Busy times may be up to a minute old on the page; the booking itself checks again.
- A meeting added to the calendar by hand in the seconds between the check and the booking can still overlap. Nobody can prevent this from outside the calendar.
- A link changed or a meeting deleted by hand at Google or Zoom is not noticed until the meeting changes here.
- Zoom's limits of the creator's plan apply, for example the length of a meeting on a free one.
- Disconnecting leaves the events and links that already exist.
- Disconnecting Google takes the permission back at Google, which removes it for the whole account. Two platforms of one installation that use the same Google account lose it together, and the second one is told to connect again.
- A payment that comes after its time was given up is refunded also when the creator's calendar has taken that time.
