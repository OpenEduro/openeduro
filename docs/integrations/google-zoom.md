# Google Calendar, Google Meet and Zoom

How to connect bookings with Google and Zoom (ADR 0059). Google is set up once, by whoever runs the installation. Zoom is set up by each creator, in their own account. Both are optional: without them, meetings are on site or behind the creator's own fixed link.

The names of buttons are from the services' documentation read on 2027-01-01 and may change.

## Google: once per installation

You need a Google account and the panel's address, the same as `BETTER_AUTH_URL`.

1. Open the [Google Cloud console](https://console.cloud.google.com/) and create a project, or choose one.
2. Find **Google Calendar API** in the API library and enable it in that project.
3. Open **Google Auth platform** → **Branding** → **Get started**. Give the app's name and a support email, choose the audience **External**, add a contact email and create it.
4. Open **Data Access** → **Add or remove scopes**, add these and save:
   - `openid`
   - `https://www.googleapis.com/auth/userinfo.email`
   - `https://www.googleapis.com/auth/calendar.freebusy`
   - `https://www.googleapis.com/auth/calendar.events.owned`
5. Open **Clients** → **Create client**, choose **Web application**, and under **Authorized redirect URIs** add the panel's address followed by `/api/calendar/google`:
   - on a server: `https://app.example.com/api/calendar/google`
   - in development: `http://localhost:3000/api/calendar/google`
6. Copy the client ID and the client secret into `.env`, then restart the web app **and** the worker:

   ```
   GOOGLE_CALENDAR_CLIENT_ID=…
   GOOGLE_CALENDAR_CLIENT_SECRET=…
   ```

7. Open **Audience** and press **Publish app**. An app left in **Testing** lets in only the test users you list, and each connection stops working after 7 days.
8. In the panel, open **Ustawienia → Integracje** and press **Połącz z Google**. Leave every permission ticked on Google's screen.

**The warning about an unverified app.** Until Google verifies the app, its screen warns about it, and at most 100 people can connect in the project's whole life. That is enough for an installation of your own: choose the advanced option on the warning and go on. An installation for many creators needs Google's verification.

## Zoom: once per creator

You need the right to create such apps in the Zoom account; its owner and admins have it.

1. Sign in to the [Zoom App Marketplace](https://marketplace.zoom.us/), open **Developers** and choose to build an app.
2. Choose **Server-to-Server OAuth app**, name it and create it.
3. Under **Information**, fill in the company's name and the developer's contact: Zoom needs them to activate the app.
4. Under **Scopes**, add:
   - `meeting:write:meeting:admin`
   - `meeting:update:meeting:admin`
   - `meeting:delete:meeting:admin`
5. Under **Activation**, activate the app. An app that is not active gives no access.
6. Under **App credentials**, copy the account ID, the client ID and the client secret. In the panel, open **Ustawienia → Integracje**, press **Połącz Zoom** and paste them.

On Zoom's free plan, meetings of two or more people end after 40 minutes. Zoom's documentation does not say whether the free plan can create these apps.

## When something does not work

| What the panel says                     | What to do                                                                                          |
| --------------------------------------- | --------------------------------------------------------------------------------------------------- |
| This installation has no Google app     | The two variables are empty, or the web app was not restarted                                       |
| The Google Calendar API is turned off   | Step 2 of Google's part; it takes a few minutes to work                                             |
| Google did not give all the permissions | Connect again and leave every box ticked                                                            |
| Google shows `redirect_uri_mismatch`    | The address in step 5 differs from `BETTER_AUTH_URL`, often by `http`, a port or a slash at the end |
| "Nie działa" a week after connecting    | The app is still in **Testing**: publish it and connect again                                       |
| Zoom did not accept these details       | The app is not active, or a key was copied with a character missing                                 |
| "Brak linku" at a meeting               | The service did not answer; the panel keeps trying, and the client gets the link by email           |
