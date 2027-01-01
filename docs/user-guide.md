# 🧭 User Guide

How each role uses UrbanPulse: where to sign in, what each screen shows and what to do in it.

> [!NOTE]
> **For** the people who use the apps. It only describes what is built; what is not says
> `Planned: #N`, and what it will do is in *Screens per Role* of the
> [requirements](requirements.md#-screens-per-role). How to start the apps is in the
> [development guide](development.md) and the [demo script](demo.md).

| Status | Meaning |
| --- | --- |
| Built | Every screen of the role works as described here |
| Partial | Some screens or actions work; the rest say `Planned: #N` |
| Planned | The role can sign in, but its screens are not built |

## 📑 Contents

| Section | App | Status | What you will find |
| --- | --- | --- | --- |
| [Before You Start](#-before-you-start) | Both | — | Which app each role uses, and how to get an account |
| [Signing In and Out](#-signing-in-and-out) | Both | — | Where each role lands, the sign-in messages and how long you stay signed in |
| [Citizen](#-citizen-mobile-app) | Mobile | Partial | Sign up, report an incident, add photos and follow your reports |
| [Municipal Operator](#-municipal-operator-web) | Web | Partial | The inbox, the incident detail and its actions, and the map |
| [Technician](#-technician-web) | Web | Built | The work queue, and accepting and resolving incidents |
| [Administrator](#-administrator-web) | Web | Built | The users and the audit log |
| [Analyst](#-analyst-web) | Web | Built | The operational reports and their CSV |
| [Auditor](#-auditor-web) | Web | Built | The Overview, the audit log, its filters and the *No access* page |
| [Keeping This Guide Up to Date](#-keeping-this-guide-up-to-date) | — | — | When and how this guide changes |

## 🚪 Before You Start

### Which app

Citizens use the **mobile app**; municipal staff (operators, technicians, administrators and
analysts) use the **website**. Each app only lets in its own people:

- A citizen who signs in on the website sees *Use the UrbanPulse mobile app*.
- A staff account that signs in on the phone gets *Staff accounts sign in on the UrbanPulse
  website. The mobile app is for citizens.*, because the phone has no code step for the second
  factor.

The API checks every permission again, so this is a convenience, not the protection (see the
[permission matrix](security.md#-permission-matrix)).

### Getting an account

| Who | How |
| --- | --- |
| Citizen | *Create an account* on the sign-in screen of the mobile app (see [Sign up](#sign-up)) |
| Staff | An administrator creates the account with its role in *Users* (see [Administrator](#-administrator-web)) and gives you the initial password; you choose your own at the first sign-in |
| First administrator of a new deployment | Created once by the people who run the server ([deployment guide](deployment.md#-create-the-first-administrator)) |
| Trying the apps | The sample accounts of the [demo script](demo.md#-demo-data) (one per role) or of *Development Dataset* in the [development guide](development.md). A local build can show one button per demo account on the sign-in screen ([Quick Sign-In](demo.md#quick-sign-in)) |

## 🔑 Signing In and Out

Both apps ask for the email and the password. After signing in, each role lands on its own screen:

| Role | Lands on |
| --- | --- |
| Citizen (mobile) | *New*, the report form |
| Municipal operator | *Inbox* |
| Technician | *Work queue* |
| Administrator | *Users* |
| Analyst | *Reports* |
| Auditor (web) | *Audit log* |

A screen that your role cannot open, reached by its address or a saved link, shows *No access* at
the same address, with the link *Go to your home screen*, which leads to the screen your role lands on.

What the sign-in messages mean:

| Message | What to do |
| --- | --- |
| *The email or the password is not correct.* | Check both; the message does not say which one is wrong, on purpose |
| *Too many attempts. Wait a few minutes and try again.* | Too many failed attempts with one email; wait and try again ([rate limits](security.md#rate-limits)) |
| *This account is disabled.* | Ask an administrator (staff) or the city council (citizens) to enable it |
| *This account must change its password first.* | A new staff account signing in on the phone: sign in on the website first to choose your password (see *First sign-in of a staff account* below) |
| *UrbanPulse cannot be reached. Check your connection and try again.* | The device has no connection, or the server is down |
| *Your session has expired. Sign in again.* | The session ended; sign in again, nothing you saved is lost |
| *Your session could not be checked. Try again in a moment.* | The phone app started, but the saved session could not be checked: the server answered with an error, or the connection dropped while the session was being renewed. You are still signed in; press *Try again* |

**First sign-in of a staff account:** an account an administrator creates must choose its own
password before it can sign in, so the one the administrator typed stops working. After the email
and that password, the website shows *Choose your password*: type the new password twice (at least
8 characters, different from the one you were given) and select *Change the password*. You go back
to the sign-in form; sign in with the new password. *Back to sign in* leaves the password as it was,
and the next sign-in asks again. Changing the password also ends your sessions on other devices, within about 15 minutes.

**Second factor (staff, website):** after the email and the password, staff accounts type a
six-digit code from an authenticator app on their phone (Google Authenticator, Microsoft
Authenticator, Aegis or any other TOTP app). The first time, the website shows *Set up your second
factor* with a QR code: scan it with the app, or type the secret shown under it, then type the code
the app shows and select *Verify*. From then on each sign-in shows *Enter your code*. A code changes
every 30 seconds and works only once.

| Message | What to do |
| --- | --- |
| *That code is not correct. Check the app and type the one it shows now.* | Type the current code; check that the phone's clock is right |
| *Your sign-in has expired. Enter your password again.* | The code step lasts 5 minutes, or too many wrong codes were typed: sign in again |
| *Too many wrong codes. Wait a few minutes and try again.* | After 10 wrong codes in 15 minutes the account waits; a right password does not shorten it |
| *Too many wrong codes. Ask an administrator to reset your second factor, then set it up again.* | After 100 wrong codes in a row the code step is locked, however long you wait: an administrator resets it on *Users*, and you set up the app again on the next sign-in. If you did not type those codes, someone else knows your password: change it |
| *Your code was accepted, but the sign-in could not be finished. Enter your password again.* | The server failed right after the code; sign in again from the password |
| *UrbanPulse cannot be reached…* or *The code could not be checked…* | Your password is still valid: press *Verify* again, there is no need to type the password |

If you lose the phone, ask an administrator to reset your second factor; you set it up again at the
next sign-in. Staff accounts cannot sign in from the mobile app, which says *Staff accounts sign in
on the UrbanPulse website. The mobile app is for citizens.*

**How long you stay signed in:**

- **Website:** in that browser, across reloads and tabs, until you sign out or the session ends
  (14 days after the last sign-in or refresh, by default). Reloading the page or opening an
  incident in a new tab (Ctrl+click) keeps you signed in on the same screen, without the password
  or a code. The part of the session that renews it lives in a cookie no script of the page can
  read ([security guide](security.md)). This needs HTTPS, or the website on `localhost`: opened as
  `http://<an address>`, as in the demo on a local network, the session is kept in memory only, and
  reloading the page, opening a new tab or closing the browser signs you out.
- **Mobile app:** on that phone until you sign out from *Profile*; the session is kept in the
  phone's secure storage. If the app starts without a connection, or the server fails or takes
  more than 10 seconds to answer, it keeps the session and offers *Try again* instead of asking you
  to sign in. It asks you to sign in only when the session has ended or the phone can no longer
  read it.

> [!NOTE]
> **On the website opened as `http://<an address>`, reloading the page signs you out.** Move
> between screens with the menu and the links of the app instead, or use HTTPS or `localhost`.

*Sign out* (at the bottom of the side panel of the website, in *Profile* on the phone) ends the
session on that device only; your other devices stay signed in. If the website cannot reach the
server when you sign out, it finishes the sign-out the next time you open it in that browser, and
asks you to sign in. If another person signs in on another tab of the same browser, your tabs ask
you to sign in again instead of showing their account.

**The menu of the website** is the dark panel on the left: the sections of your role, each with its
icon, the section you are in shown in white (on an incident, the section you opened it from), and
below them your name, your role and *Sign out*. *Collapse* folds it to its icons to give the screen
more room, and the website remembers the choice in this browser; folded, each name shows beside its
icon when you point at it or reach it with the keyboard, and *Escape* hides it. In a window 640 px
wide or narrower the menu becomes a bar above the page. With the keyboard, the first *Tab* offers
*Skip to content*, and after you open a section the focus starts on its heading. The website is
made for screens of 1024 px and wider.

## 📱 Citizen (Mobile App)

Three tabs: *New*, *My reports* and *Profile*.

### Sign up

1. On the sign-in screen, tap *Create an account*.
2. Enter your full name, your email and a password, and tap *Create account*. The form says what
   a valid password needs, and a field that is empty or not valid says so under it when you leave
   it; the account is not sent until every field is right.
3. The app signs you in and opens *New*. If that sign-in fails, it says *Your account is ready.
   Sign in to continue.* and takes you back to sign in.

If the email already has an account, the app says so: sign in instead.

### Report an incident

1. Open the *New* tab. The first time, the phone asks whether UrbanPulse may use your location,
   and the screen says why: only to put the pin on the incident you report. If you allow it, the
   map above the form opens on your position; if you refuse it, or the phone cannot read your
   position or find it within 15 seconds, it opens on the centre of Málaga and says why. You can
   report either way, but without your position you have to move the map to the incident first:
   the centre of Málaga is only where the map starts, and *Send report*, at the bottom of the
   screen, stays disabled and says *Move the map to put the pin on the incident.* until you move
   it. *Open settings* lets you allow the location later: when you come back to the app, it reads
   your position.
2. Move the map until the pin in its centre points to the incident. The map stays inside the area
   of Málaga it covers. Under the map, the app says the pin is on your GPS position and how
   accurate the phone said it is (for example *accurate to about 12 m*; outdoors it is usually a
   few metres, indoors much worse), or that the phone did not say. Once you move the map it says
   *You placed the pin on the map.*, and no accuracy is sent with the report; a screen reader
   announces where the pin is, by its coordinates (*Pin placed at 36.7196, -4.4214.*), or by the
   name of the address you chose in the search. *Use my position* reads your position again and
   puts the pin back on it. A position the phone finds after you moved the map, which indoors can
   take up to 15 seconds, does not move the pin, even if you had tapped *Use my position* before
   moving it: tap it again. If your position is outside that area, the map stops at its border and
   says so: *Send report* stays disabled until you move the map to the incident. With *Reduce
   Motion* on, the map jumps to your position instead of gliding there.

   Instead of panning, you can write the street in *Search an address in Málaga* above the map
   (for example *Calle Larios 5*) and tap *Search*, or the search key of the keyboard: it searches
   only then, never while you type. Choose one of the places it lists and the map and the pin jump
   there, as if you had moved the map yourself; then adjust it if needed. It only finds places in
   Málaga. If nothing matches, after too many searches in a minute, or when the search is not
   available, it says so: move the map by hand, the report does not need the search.
3. Write a **title** (a short summary) and a **description** (what happens and where). Both are
   required: a field left empty says so when you leave it or when you send the report.
4. Choose a **category** if one fits. It is optional: staff classify the report if you leave it
   as *None*. If the categories cannot be loaded, you can still report without one, or tap
   *Try again*.
5. Tap *Send report*. While it is sent the button says *Sending…* and a second tap does nothing.
   Once the server has saved it, the form gives way to *Report sent.* and what happens next, with
   *Add photos*, *See my reports* and *Report another incident*, which opens an empty form.
   If you leave the *New* tab after sending, you find that empty form when you come back.

If the map cannot load, a notice replaces it and *Try again* loads it again. Meanwhile the report
uses your GPS position; without it, *Send report* stays disabled and says
*The report needs the map or your GPS position.* until your position is back, or until the map is
back and you move it to the incident. What you wrote is kept.

If the server cannot be reached, or does not answer (the app waits up to 30 seconds for each
request), the app says that the report was not sent and that what you wrote is kept, so you can
tap *Send report* again. If the server had kept the report and only its answer was lost, sending it
again without changing it confirms that same report: it appears once in *My reports*. If you change
the report before sending it again, it is sent as a new report, so the first one, if it was kept,
may also be in *My reports*.

The report is saved as soon as you send it. Photos are optional, and a photo that cannot be
uploaded never loses the report.

### Add photos to a report

You can add photos while the report is waiting for review: right after sending it (*Add photos*
in the confirmation), or later with *Add photos* in its detail. Once the city council reviews the
report, the button disappears.

The screen says how many photos the report already has, and the buttons stay at the bottom of the
screen.

1. Tap *Take a photo* or *Choose from gallery*. The first time you take a photo, the phone asks
   whether UrbanPulse may use the camera. If you refuse, the screen offers *Open settings*; the
   gallery still works.
2. The photo uploads as soon as you choose it, in a row of its own with its thumbnail: *Waiting…*
   while another photo uploads, then *Uploading…* with the percentage and a bar, and *Uploaded*.
   The app makes the photo smaller before sending it, so it uploads faster. You can choose more
   photos while one uploads: they go one after the other. If you leave the screen before they are
   all uploaded, the app asks first: *Leave* drops the photos still waiting and lets the one being
   uploaded go on without showing whether it worked, and *Stay* keeps the screen.
3. When the report has as many photos as it can take, the buttons give way to
   *This report already has the most photos it can have.*

If the connection fails, the app tries again on its own a couple of times. If it still cannot
upload the photo, its row says that your report is saved without it, and *Try again* sends the same
photo again; it is never stored twice. A photo that is refused for another reason, such as being
too large, says why and offers *Remove*. If the city council reviews the report while you add
photos, the screen says that photos can no longer be added.

The report is accepted even when the address, neighbourhood or district cannot be worked out at
that moment. The district and neighbourhood come with the report, from the official boundaries of
Málaga the backend keeps: a position outside Málaga has none, and they show *Not available* until
the backend has loaded those boundaries (#59). Under the district, the detail credits the source
of those boundaries, *Ayuntamiento de Málaga, datosabiertos.malaga.eu*, as its licence asks. The
street address is looked up from the position just after you send the report: until it arrives it
says *Looking up the address…*. A position outside Málaga says *No address: the position is outside
Málaga*, and an address that cannot be found says *Not available*.

### Follow your reports

*My reports* lists your reports, newest first, in two groups, by the status of the incident each one
belongs to now:

- **Open:** still being handled.
- **Closed:** finished: closed or rejected.

When the city council finds that your report and another citizen's are about the same problem, it
joins them into one incident. Your report stays yours, with what you wrote and your photos, and
from then on shows the status of that incident: a report joined to an incident still being handled
stays in *Open*. You never see the other citizen's report, their name or what they wrote.

A report with photos shows a small thumbnail of the first photo you uploaded; the list downloads
a small version of it, so it loads quickly on a slow connection. Scroll down to load more, and
pull down to refresh. With no open reports, the list says so and offers *Report an incident*.
If the list cannot be refreshed, it keeps the reports it has and says when they were loaded, and
whether UrbanPulse could not be reached. Tap a report to see:

- **Details:** the category of the incident (*Not set yet* when nobody has classified it), when you
  sent the report, when the incident was last updated and, once closed, when it was closed.
- **Location:** the address, neighbourhood and district of the pin you placed, and its coordinates
  and accuracy; *Not available* when a value is not known. They stay those of your pin after your
  report is joined to another one. The district shows *Ayuntamiento de Málaga, datosabiertos.malaga.eu* under it, the source
  of the district and neighbourhood (#59). The address shows *© OpenStreetMap contributors* under
  it, the source it comes from, or why there is none: *Looking up the address…* or *outside
  Málaga*. While it is being looked up, the report checks again on its own for two minutes; then
  it says *The address has not arrived yet. Pull down to check again.*
- **History:** a timeline of each change of status, oldest first, with its date and time, each
  marked with the icon and colour of its status, as at the top of the report. Your report shows
  as yours (*You*) and every other change as the *City council*'s. A rejection shows
  its **reason**. When the city needs more details, the entry shows a *Message from the city
  council*. If your report was joined to another one, the timeline says *Joined to another report
  of the same problem* at that moment, without the reason, and goes on with the changes of the
  incident it joined.
- **Photos:** the photos you uploaded, oldest first, after the location; a report without photos
  has no *Photos* section. A photo you add later appears when you go back to the report. If the
  photos cannot be loaded, the section says so with *Try again*, and the rest of the report still
  shows; a single photo that cannot be loaded says *This photo could not be loaded.* with its own
  *Try again*, and one that was removed says *This photo is no longer available.* Pulling down to
  refresh tries the photos that failed again. Photos added by the city council's staff are not
  shown to you.

*Add photos* shows while the incident your report belongs to waits for review.

A report that was removed, or that is not yours, says *This report was not found* with *Back to
my reports*. A report that cannot be refreshed stays on screen and says when it was loaded.

You only see what the city shares with you: internal notes of the staff, priorities and who made
each change are not shown to citizens.

### Profile

Your name and email, the *Notifications* switches and *Sign out*. The app asks before signing
you out, because a report you are writing in *New* and have not sent is lost.

*Notifications* chooses how the city tells you that the status of one of your reports changed.
Each switch saves when you tap it and moves only after the change is saved; if it cannot be saved,
the switch stays as it was and the screen says so.

- **Push notifications:** a notification on your phones. The switch is one for your account, not
  for this phone: once it is on, it arrives on every phone where you sign in with notifications
  allowed, up to 5 phones; signing in on a 6th stops it on the phone you added first. The first
  time you turn it on, the phone asks you to allow notifications; if you say no, the switch stays
  off and the screen explains how to allow them in the phone's settings, with a link to open them.
  If the switch is on but this phone does not allow notifications, for example on a second phone,
  the screen says they do not arrive there and offers *Allow on this phone*.
  Tapping a notification opens that report. It is off until you turn it on. Signing out stops it on
  that phone.
- **Email:** a message to your account's email. It is on until you turn it off.

A notification names your report and its new status, and gives the reason only when the city
council asks you for more details or rejects the report. If the city council joins your report to
another report of the same problem, a notification tells you so, and from then on you get the status
changes of the joined problem, always with the title of your own report.

## 📥 Municipal Operator (Web)

The menu shows *Inbox* and *Map*.

### Inbox

The incidents, newest first, a page at a time, with the title, street address, category, status,
priority and the date it was reported. A category or priority that is not set shows *Not
classified* or *Not set*; an address that is not there yet says *Looking up the address…* until the
list loads again, and one outside Málaga or not found says so. Each incident takes one line: a text
too long for its column ends in *…*, and shows whole when you rest the mouse on it or reach its row
with the keyboard. Above the list, a count says how many incidents match and which page is shown,
such as *24 incidents, page 2 of 3*. Under the list, when a row shows an address, *Addresses: ©
OpenStreetMap contributors* credits the source of the addresses and opens it. On a narrow window the
list scrolls sideways: press *Tab* until the list is focused, then the arrow keys.

The menu and the sign-in open it with the filters you last used on it in this browser, and on the
reports waiting for a review the first time: the status *Reported* is ticked. *Clear filters* lists
every incident, and the menu and the sign-in then open it that way.

- **Filters:** status, category, priority, department and the days it was reported (*Reported
  from* and *to*, both included, in Málaga time, or in one click with *Reported in*: *Today*,
  *Last 7 days* or *Last 30 days*). They combine with each other, and each change
  applies at once and goes back to the first page. The department is the one the incident is
  assigned to now. Several statuses can be ticked at once: the list shows the incidents in any of
  them, and with none ticked it shows every status. Category and department work the same way:
  their button opens a list to tick one or several, and says what is ticked (*All categories*,
  a name, or *2 categories*); *Escape* or a click outside closes it. Ticking every category is
  not the same as none: the incidents without a category are left out (and without an active
  assignment, for the departments). District works the same way, with the official names of the
  open data portal of Málaga (*CENTRO*, *CIUDAD JARDIN*); an incident whose district is not known
  yet, or that is outside Málaga, never matches it (#59).
- *Previous page* and *Next page* change the page. The filters and the page are part of the address
  (`/inbox?status=REPORTED&page=2`), so you can bookmark them or send them to a colleague. If the
  link or a reload asks you to sign in first, the inbox opens with those filters afterwards. A value
  in the address that is not valid, such as an unknown status, is left out. A page past the last
  one, however large its number, says that it has no incidents and offers *Go to the first page*.
- The title of an incident, or a click anywhere else on its row, opens its detail, and *Back to
  the inbox* returns to the same filters and page. Dragging to select text, or a click with *Ctrl*,
  *Shift* or *Alt*, does not open it (a double click on a word does); *Ctrl* and a click on the
  title opens it in a new tab.
- When no incident matches, the page says so and offers *Clear filters*.
- Everything works with the keyboard: *Tab* moves between the filters, the titles of the rows and
  the buttons, *Enter* opens them and *Space* ticks a status. A day can be typed; it applies once its year has four
  digits. After *Clear filters*, the focus goes to the first status.

### Incident detail

- **Heading:** the title and, under it, the status, the priority (*Priority not set* when there is
  none), when it was reported and its last change.
- **Report:** the description, category, why the priority was given and, once closed, when it was
  closed.
  A merged incident says first that it was *Merged into another incident of the same problem*,
  with *Open the incident it was merged into*.
- **Reports:** what each citizen sent about this problem, oldest first, ten per page: the report
  that opened the incident and those of the incidents merged into it, each with its title,
  description, the category the citizen chose, its position and when it was sent, never who sent
  it. A report that came from a merged incident links to it, *From a merged incident*, whose
  history says why it was merged. A merged incident has none: they moved to the one it joined.
- **Photos:** the photos attached to the incident, each with its file name, or *No photos were
  attached.* They are only shown inside the signed-in app; there is no public link to them. Press a
  photo to see it larger: *Previous* and *Next* (or the arrow keys) move between the photos, and
  *Close* (or *Escape*) goes back to the photo you opened it from.
- **Location:** address, neighbourhood, district, coordinates and the accuracy the phone reported
  (for example *within 12.5 m*). A value that is not known says *Not available*: it is never left
  empty or guessed. The address, such as *Calle Larios, 5, 29005 Málaga*, is looked up from the
  position after the report and comes with *© OpenStreetMap contributors*, which opens the source.
  The district comes with *Ayuntamiento de Málaga, datosabiertos.malaga.eu*, which opens the open
  data portal (#59). Until the address arrives it says *Looking up the address…* and checks again
  on its own for two minutes, so the address shows up without a reload. Then it says *The address
  has not arrived yet.* with *Check again*, which looks once more, as the *Context* section does
  with the weather; when a read of the incident failed, *Try again* in the notice at the top does
  that instead. A position outside Málaga says so.
- **Context:** the weather near the incident's position when it was reported, such as *Rainy*, with
  the time it was recorded and *Weather data by Open-Meteo.com*, which opens the source. The weather
  usually arrives up to 45 minutes after the report, and later after an outage of the weather
  service: until then it says *Getting the weather… It usually takes up to 45 minutes.* and checks
  again on its own every minute for 45 minutes. Then it says *The weather has not arrived yet.*
  and offers *Check again*, which looks once more. When there is no weather, it says *Weather not
  available* and why; it never shows a guessed value.
- **History:** a timeline of every change of status, oldest first, with its date and time, who made
  it, their role and the reason. Entries the citizen does not see are marked *Internal*, as the
  note under the heading says; of the others, the citizen sees only the reason of a rejection or of
  a request for information. The changes of category and priority appear among them as
  *Classification changed*, with who made them and each new value next to the one it replaced. The
  comments appear as *Comment*, with who wrote them, their role and the text. Both are always
  internal. If they cannot be loaded, the status changes stay on screen with *Try again* for the
  rest. A merge appears on the merged incident as *Merged into another incident*, and on the one it
  joined as *Reports of another incident merged in*, internal, both with its reason.
- **Actions:** the actions allowed for the status of the incident. When there are none, as on a
  rejected, closed or merged incident, it says *Only comments are available for this incident.*
- **Classification:** choose the category and the priority, write why the incident has that
  priority and press *Save classification*. A priority always needs its reason; you can change
  only the category, only the priority or both. The button stays disabled until you change
  something, and the page says *Classification saved.* only once the server has kept it; the inbox
  shows the new values when you go back to it.
  - If someone else changed the classification since you opened it, nothing is saved, so their
    change is never undone without you seeing it: press *Reload the incident*. The fields you did
    not change show the classification as it is now and what you typed is kept: check them and
    save again.
  - If the server answers with an error, nothing is saved and what you typed is kept, so you can
    save again. If it cannot be reached, what you typed is kept too, but the change may have been
    saved anyway ([below](#when-something-fails)).
- **Merge into another incident:** on a reported or validated incident that is the same problem as
  another one. The panel lists the open incidents reported near it around the same time (by default
  within 50 metres and 30 days, which the deployment can change), closest first, each with its
  status, how far it is, its category, when it was reported and its address, and *Open* to see it in
  a new tab. Choose the incident it joins, write *Why they are the same problem* and press *Merge
  the incident*; the button stays unavailable until you choose one and says why. A dialog asks you
  to confirm, because merging is final: this incident becomes *Merged*, and its reports and their
  photos move to the one you chose, where they are worked on. Its citizens are told, by push or
  email if they turned it on, that their report joined another report of the same problem, never
  your reason. The page says *Incident merged: its reports are now in the incident it joined.* only
  once the server has kept it. When no incident is near, it says so and there is nothing to merge
  into.
  - If either incident changed since you opened it, nothing is merged and your reason is kept:
    press *Reload the incident*, which also reads the incidents nearby again, check them and merge
    again.
  - If the incidents nearby cannot be loaded, press *Try again* in the panel.
- **Validate, request information or reject:** on a reported incident, decide what to do with
  it.
  - *Validate the incident* when it is a real incident the city council handles. Save its category
    and priority in *Classification* first: until then the button is disabled and says so. It goes
    to *Validated*, so it can be assigned.
  - When you need more details, write them in *Message to the citizen* and press *Send the
    request*. The citizen sees your message in the history of their report, and the incident stays
    reported, so you can ask again or decide later.
  - When it is not an incident the city council handles, write why in *Reason for the citizen* and
    press *Reject the incident*. The citizen sees your reason, so do not write internal data in
    it.
  - Rejecting asks first: *Reject the incident* opens a question that says it is final, and only
    *Reject the incident* in it sends the rejection; *Cancel* or *Escape* sends nothing.
  - A message or a reason has at most 2,000 characters, an emoji counting as one, and the field
    shows how many you have typed. A longer one, typed or pasted, is never cut: nothing is sent,
    and the form says so and keeps your text.
  - If someone else changed the incident since you opened it, nothing is saved: press *Reload the
    incident* and check it. If the server answers with an error, nothing is saved either. In both
    cases what you typed is kept. If it cannot be reached, what you typed is kept too, but the
    action may have been saved anyway ([below](#when-something-fails)).
- **Assign or reassign:** on a validated or reopened incident, choose the *Department* that takes
  care of it and, if you want, a *Technician* and a *Team*, and press *Assign the incident*. Without
  a technician, it stays with the department and is in nobody's work queue. A reopened incident
  starts from its last assignment, and you can assign it to the same people again. On an assigned
  incident the form is *Reassign*: it starts from the active assignment, the button stays disabled
  until you change something, and the previous assignment is kept in the history. The page says
  *Incident assigned.* or *Incident reassigned.* only once the server has kept it, and the
  incident then shows in the work queue of its technician.
  - If someone else changed the assignment since you opened it, nothing is saved, so their change
    is never undone without you seeing it: press *Reload the incident*. The fields you did not
    change show the assignment as it is now and your choices are kept: check them and assign again.
  - If the server answers with an error, nothing is saved and your choices are kept, so you can
    send them again. If it cannot be reached, your choices are kept too, but the assignment may
    have been saved anyway ([below](#when-something-fails)). If the technicians cannot be loaded, you can still
    assign the department only.
- **Verify and close, or reopen:** on a resolved incident, check the technician's work. Press
  *Close the incident* when it is well done: closing is final, the incident shows when it was
  closed and the citizen sees it as closed. When it is not well done, write why in *Reason for
  reopening* and press *Reopen the incident*: it goes back to *Reopened*, so it can be assigned
  again, and the citizen sees the status but not your reason. Both ask first, in a question that
  says what the action does; *Cancel* or *Escape* sends nothing. The page says *Incident closed.* or
  *Incident reopened: it can be assigned again.* only once the server has kept it.
  - If someone else changed the incident since you opened it, or already closed or reopened it,
    nothing is saved: press *Reload the incident* and check its status. Your reason is kept.
  - If the server answers with an error, nothing is saved and your reason is kept, so you can send
    it again. If it cannot be reached, your reason is kept too, but the action may have been saved
    anyway ([below](#when-something-fails)).
- **Comment:** a note for the other staff of the incident, such as instructions for the
  technician, in any status. Write it in *Comment text* (up to 2,000 characters) and press *Add
  comment*. The citizen never sees comments. The page says *Comment added.* only once the server has
  kept it, and then empties the text; if it was not kept, the text stays so you can send it again.
  If the server could not be reached, the comment may have been kept anyway: check the *History*
  before sending it again, or it may appear twice.
  The comment then shows in the *History*, without reloading the page.

The link at the top leads back to where you opened the incident, as you left it: *Back to the
inbox* to the same filters and page, or *Back to the map* to the same filters and search. An
incident opened from a link, a bookmark or the audit log, or reloaded, leads *Back to the inbox*
with the filters you last used on it, as the menu does. An incident that does not exist shows
*Incident not found*.

Dates are shown in Málaga time.

> [!WARNING]
> **Rejecting and closing are final:** the incident cannot change its status again, so check it
> before you press *Reject the incident* or *Close the incident*.

### Map

The incidents on the base map of Málaga, with the same filters as the inbox, and beside it a
summary of how many they are. The menu opens it with the filters you last used on it in this
browser, and the first time on every status that can still change: everything except *Rejected*,
*Closed* and *Merged*. The screen fills the window, so the whole map is seen without
scrolling on a window at least 800 pixels wide and about 560 tall, also with the browser zoomed
(a 1,280-pixel laptop screen at 150 % is 853). With the filters open, the map shrinks to make room;
below about 280 pixels of map the page scrolls instead.

- **Search:** the box in the toolbar finds the incidents whose title or description contains what
  you type, ignoring capitals and accents: `camion` finds *Camión mal aparcado*, and `ano` finds
  *año*. The words are
  searched together, as you typed them: `farola rota` does not find *Rota la farola*. Press
  *Enter* or *Search*; it needs 3 to 100 characters, and says so if not. It works with the filters,
  stays in the address and in the line of the folded filters, and *Clear filters* removes it too.
  Empty the box, with the keyboard, *Escape* or its ✕, to stop searching. It is there in full
  screen as well. Only the map searches: the inbox and the work queue have no search. Unlike the
  filters, the search is not kept for the next time you open the map from the menu.
- **Filters:** they are folded, so the map keeps the room. *Filters* opens and closes them, and
  says how many apply, for example *Filters (1)*; the search is not one of them. While folded, a
  line next to it names them, the search included, with *Clear filters*. Every *Clear filters* of
  the map empties the search as well. The filters stay in the address, so a reload or a shared link
  keeps them. *Reported in* sets the days in one click: *Today*, *Last 7 days* or *Last 30 days*,
  ending today in Málaga; pressing the chosen one again removes the days. The inbox and the work
  queue have it too.
- **Summary:** at the side of the map (under it on a screen narrower than 800 pixels), the same
  incidents as the map, counted. It is read again with the map.
  - **What it shows:** how many there are, and then parts that each fold to their title: how many
    of each priority; charts by status, category and department; and *Latest reported*, the five
    newest incidents, as of the last refresh, with their status and how long ago they were
    reported, each opening its
    summary like a marker. The parts you fold stay folded the next time, in this browser and for
    your user.
  - **Customize:** ticks which of those parts the summary shows; the total always stays. A part
    you untick is gone, not folded, and stays gone the next time, in this browser and for your
    user. To see fewer categories or departments, use the filters instead: they narrow the map
    and the summary together.
  - **How it counts:** all the incidents that match the filters, in the whole city, also those
    outside the part of the map on screen or beyond the 1,000 the map draws. A
    count from 10,000 is written short (*12.3K*), with the exact number on hover. The status bars
    have the colours of the markers, and each category bar has the icon of its markers beside its
    name. *Not classified*, *Not assigned* and *No priority* count the
    incidents without a category, an active assignment or a priority.
  - **When something fails:** if it cannot be loaded, it says so with *Try again*. If a refresh
    fails, the counts you saw stay with a warning, never as zeros, and *Latest reported* keeps the
    incidents you saw and says from when. A chart that cannot be shown gives its figures as a table.
  - **With a screen reader:** each chart is read as a table of its figures.
- **Markers:** each incident is a dot. Its status is its colour and the small icon at its top
  right, the same icon and colour as the status in the lists, such as a thumb up for *Validated*;
  each of the eight statuses has its own. Its size is its priority: the higher, the bigger, and a
  *High* one also has a dark border. The icon inside it is its category, such as a bulb for
  *Street lighting*; an incident without category, of a category without an icon of its own such
  as *Other*, or of a retired category, shows three dots. *Map key*, in the bottom-left corner of
  the map, explains the three, with each status, each category and their icons; it opens and
  folds, and stays as you left it.
- **Zoom and full screen:** the buttons in the top-right corner of the map zoom in, zoom out and
  show the whole screen of the map, with its filters and summary; *Escape* or the same button
  brings the page back. Each says its name when you point at it or reach it with *Tab*, and
  *Escape* hides the name. The map also zooms with *+* and *-* once it has the focus.
- **Groups:** when you zoom out, nearby incidents join into a dark circle with their number, and the
  highest priority among them is written beside it (*High*, *Medium* or *Low*; nothing when none has
  a priority). Where groups are close together and there is no room, the priority is left out: zoom
  in to read it. A group shows no category icon; zoom in to see them. Click it to zoom in until it
  splits.
- **An incident:** click a marker to open its summary at the side, in the place of the counts:
  title, status, priority, category, when it was reported and the description. *Manage* opens its
  detail, whose *Back to the map* returns to the map with the same filters and search, and *Close* or *Escape* brings the counts back. If the incident left your view since the
  last refresh (a technician's incident was assigned to someone else), the summary says *Incident
  not found*, and the next refresh removes its marker. Closing an incident does not make its
  summary say *Incident not found*.
- **Live:** the map reads the incidents again every 15 seconds, and the line above it says when,
  for example *18 incidents on the map · Updated 10:42*. The incidents already on the map change
  in place: a new status shows at once, and an incident that leaves the filters goes away. A new
  report does not appear on its own, so nothing moves while you work: the line says *1 new
  incident not on the map yet* with *Show on the map*, which adds it. The summary beside the map
  already counts it. An open summary is read again at the same time, so it shows the same status
  as its marker. If a refresh of the summary fails, it keeps what it showed, with a warning that the
  incident could not be refreshed and *Try again*.
- **List:** *List of the incidents on the map*, under the summary, has every incident on the map,
  the newest reported first. With the keyboard, *Tab* to it, *Enter* to open it and *Enter*
  on an incident to open its summary and centre the map on it.
- **What it draws:** the incidents in the part of the map on screen. Each time you stop moving or
  zooming, the map reads the incidents of the new part and draws them all, without the notice of
  new reports: they are new to the screen, not to the city. It draws at most 1,000, the newest
  reported, whatever their priority or status; if more match there, it says how many older ones it
  left out: zoom in or narrow the filters to see the rest.
- When no incident matches, the page says so and offers *Clear filters*; the map stays.
- If a refresh fails, also halfway through reading the incidents of a new part of the map, the
  markers you saw stay with a warning, and the map tries again on its own.
  If the server cannot be reached, one warning above the map covers the map, the summary and
  *Latest reported*, with one *Try again* that reads the three again; the focus then goes to the
  line that counts the incidents. If the map was read but another part cannot reach the server, or
  fails for another reason, that part keeps its own warning. If the base map cannot be loaded, the
  page says so; the filters and the list keep working.

### When something fails

If the incidents cannot be loaded, the page says so and offers *Try again*; it says whether the
server could not be reached or answered with an error. The app retries a few times on its own
before showing it, and the filters stay as they were. If the categories or departments cannot be
loaded, that filter says so and is disabled; the other filters keep working.

Without a connection, the website does not wait for it to come back: a page says that the server
cannot be reached with *Try again*, and loads by itself once the connection returns. An action says
so in its form and keeps what you typed. Nothing is sent later on its own, so a rejection you gave up
on is never sent once the connection returns.

The website waits up to 30 seconds for the server to answer. When it says that the server cannot be
reached, the change may still have reached it, for example when the connection dropped after the
server kept it, or the server answered late. Sending it again is safe for every action on the
incident: if the first one was kept, the page says that the incident changed, and *Reload the
incident* shows it. A comment has no such check, so look at the *History* before sending it again.

The incident detail is read again when you come back to its tab. If that fails, the incident stays
on screen with every form and what you typed in it, under a notice that it could not be refreshed,
with the time it was read and *Try again*. Only the first load of the page shows the failure
instead of the incident.

In the incident detail, if the photos cannot be listed, the *Photos* section says so with *Try
again* and the rest of the detail stays. The *Context* section works the same way when the weather
cannot be loaded. If one photo cannot be loaded, its tile says *This photo
could not be loaded.* with its own *Try again*, and the other photos still show.

## 🔧 Technician (Web)

The menu shows *Work queue*, where you land, and *Map*: the operator's [map](#map) with only the
incidents assigned to you, opened like the queue: with the filters you last used on it in this
browser, and the first time on *Assigned* and *In progress*.

### Work queue

The incidents assigned to you now, newest first, a page at a time, with the same columns as the
operator's inbox. The menu and the sign-in open it with the filters you last used on it in this
browser, and on the work still to do the first time: the statuses *Assigned* and *In progress* are
ticked. Tick other statuses, or *Clear filters*, to see the incidents you resolved. The filters are
those of the inbox, *Reported in* included.

- **Filters:** the same as in the [inbox](#inbox), and they work the same way: they combine, they
  are part of the address and the page goes back to the first one. They only search your own
  incidents.
- The title of an incident, or a click anywhere else on its row, opens its detail, and *Back to
  the work queue* returns to the same filters and page.
- An incident leaves the queue when it is assigned to someone else.

### Incident detail

The report, its photos, the location, the weather and the history, as the operator sees them (see
[Incident detail](#incident-detail)), and the actions of the technician:

- **Accept the work**, on an *Assigned* incident: press *Accept* when you start working on it. It
  becomes *In progress*, and the citizen sees it.
- **Resolve**, on an incident *In progress*: write the *Resolution notes* (what was done, up to
  2,000 characters) and press *Mark as resolved*. The notes are required. The citizen sees that it
  is resolved, not your notes.
- **Comment**, in any status: a note for the operators, such as a complication you found, as in
  the [operator's detail](#incident-detail). The citizen never sees it.
- On any other status there is no other action: it says *Only comments are available for this
  incident.*

The page says *Incident accepted: it is now in progress.* or *Incident resolved.* only once the
server has kept the change. If it was not kept, your notes are still there:

- Someone else changed the incident since you opened it, or it no longer allows the action:
  press *Reload the incident* and check it before trying again.
- It is no longer assigned to you: *Reload the incident* shows *Incident not found*.
- The server answers with an error: nothing changed, try again.
- The server cannot be reached: the change may have been kept anyway. Try again: if it was kept,
  the page says that the incident changed, and *Reload the incident* shows it.

The link at the top leads back to where you opened the incident: *Back to the work queue* or
*Back to the map*, as you left it. An incident opened from a link or a bookmark, or reloaded, leads
*Back to the work queue* with the filters you last used on it, as the menu does. An incident that
is not assigned to you, opened from a link, shows *Incident not found*.

## 🏢 Administrator (Web)

The menu shows *Users*, where you land, *Inbox*, *Map*, *Audit log* and *Reports*.

- **Inbox and incident detail:** an administrator can do everything an operator can
  ([ADR-0020](adr/0020-incident-lifecycle-transitions.md)), so see
  [Municipal Operator](#-municipal-operator-web).
- **Users:** every account, staff and citizens, sorted by name, 20 per page, with its role and
  whether it is *Active* or *Deactivated*. Your own row says *(you)*. On a narrow window the list
  scrolls sideways with the keyboard, as the [inbox](#inbox) does.
  - Filter with *Name contains*, *Email contains* (the text anywhere in it, capitals or not) and
    one or several *Roles*. The filters and the page stay in the address.
  - **New staff account:** name, email, initial password (at least 8 characters) and role
    (operator, technician, analyst or administrator; citizens create their own account in the
    mobile app). Give the person the password in a safe way: at their first sign-in they must
    choose their own, so the one you typed stops working. An email that already has an account
    is refused under *Email*. If the server could not be reached and *Try again* then finds the
    email taken, the first attempt may have created the account before its answer was lost: the
    form says so, and *Show it in the list* filters the list by that email.
  - The name of an account, or a click anywhere on its row, opens the account under its row; the
    name or *Close* closes it. While an account is open, a click on a row does nothing, so copying
    an email does not lose a change; the name of another account opens that one instead. Change the name or the role and select *Save changes*.
    Only what you changed is sent, so a change another administrator made to a different field at
    the same time is kept; if you both change the same field, the last save wins. A role change
    asks you to confirm first, and reaches the person at the latest about 15 minutes later, when
    their session refreshes. Your own new name shows in the menu as soon as it is saved.
  - *Deactivate account* asks you to confirm. The person cannot sign in any more, and their open
    sessions end within about 15 minutes. Accounts are never deleted: incidents and the audit log
    keep referring to them. *Reactivate account* lets them sign in again.
  - **Second factor:** in an opened staff account, *Reset second factor* is for a person who lost
    their phone, or whose code step is locked after 100 wrong codes in a row (the audit log shows
    *Second factor locked*; if they did not type those codes, ask them to change their password
    too). Write the reason under *Reason* (it is kept in the audit log, so write no personal data),
    press *Reset second factor* and confirm in the dialog. Their sessions end within about 15
    minutes and they set up the second factor again at their next sign-in. If you are the last
    administrator and lose your own phone, the maintainer follows the emergency procedure of the
    [deployment guide](deployment.md).
  - You cannot change your own role or deactivate yourself, and a citizen account keeps its role.
  - A technician with incidents *In progress* keeps the account and the role until they resolve
    them, because nobody else can: the panel says so and names up to five of them. Incidents only
    *Assigned* do not stop you; reassign them from the incident detail.
  - Every change appears in the *Audit log*; a name change records that the name changed, not the
    name.
  - If the server cannot be reached, the form says so with *Try again* and keeps what you typed.
  - If the list cannot be read again, for example when you come back to the tab, it stays on screen
    with an open account and what you typed in it, under a notice with *Try again*.
- **Audit log:** who did what and when, newest first, 20 entries per page. Each row shows the
  actor, the action, the record it was about and, one line per field, the value the change
  replaced and the one it set, in words (*Role: Technician → Municipal operator*, *Category: none
  → Street lighting*). Names and incident titles are the current ones; a record that no longer
  exists says so, and so does a category that was deactivated. An incident links to its detail. On
  a narrow window the list scrolls sideways with the keyboard, as the [inbox](#inbox) does.
  - The log opens on the last 30 days, today included (see *Audit log* in [Auditor](#-auditor-web)).
  - If the list cannot be read again, it stays on screen under a notice with *Try again*.
  - Filter by one or several actions and by days (both included, in Málaga time). Click an
    actor's name to see only their entries; the chip in the filter bar removes that filter.
    *Show only this incident*, on a row about an incident, does the same for that incident.
  - The filters and the page stay in the address, so reloading or going back keeps them.
  - The log is read-only: nobody can change or delete an entry.
- **Overview:** above the list, three figures and three charts of the entries that match the
  filters, so they change when you change them and open on the last 30 days like the list.
  - *Filtered entries* counts every entry that matches, not only the page you see. *Rejected
    incidents* and *Reopened incidents* count the incidents with a status change to that status.
  - *Changes per day* is a column per day, in Málaga time, stacked by *Incidents*, *Users* and
    *Security*; each group has its own colour and fill pattern. A day with no entries has no column.
  - *Changes per actor* is a bar per person for the 10 with the most entries, with the count at
    its end. *Other actors* adds the entries of the rest.
  - *Time in each status* shows, for each status, how long incidents stayed in it: the bar is the
    median and the mark the 90th percentile (nine in ten stays took this long or less). The time
    of an incident in its current status does not count yet.
  - Each chart has a table with the same figures for a screen reader. If a chart cannot load or
    draw, its table shows in its place.
  - If no entry matches, the figures show 0 and a note says there is nothing to chart.
  - If the Overview cannot be read, it shows a notice with *Try again*; the list keeps working.
- **Reports:** the same screen as the analyst's, see [Analyst](#-analyst-web).

## 📊 Analyst (Web)

The menu shows *Reports*, where you land. A report counts the incidents reported in a period,
with the status they have now, and never shows who reported them or where exactly.

1. Choose *From* and *To (included)*, two days of Málaga time, and how to *Group by*: status,
   category, priority, department or district. Then choose *Show report*; choosing it again with
   the same days brings the figures up to date. The screen opens on the last 30 days, grouped by
   status.
   A period has at most 366 days, both included. The limit is counted in hours, so a period of
   exactly 366 days that starts in summer time and ends in winter time is one hour too long:
   choose one day less.
2. Each row is a group, with its *Total* and how many are *Open* (any status that is not final,
   *Resolved* included), *Closed*, *Rejected* and *Merged* (joined to another incident of the same
   problem, whose row counts its reports from then on). *Median hours to close* and *95th percentile
   hours* count only the closed incidents; a dash means that none of the group is closed.
3. *Not available* gathers the incidents without that information: no category, no priority yet,
   no active assignment to a department, or no district: outside Málaga, or reported before the
   backend loaded the boundaries of the districts and not resolved yet (#59). Grouped by district,
   the screen credits *Ayuntamiento de Málaga, datosabiertos.malaga.eu* under the table, as the
   licence of the boundaries asks, and the file has it in its last column, `source`, on each
   district.
4. *Download CSV* saves the report on the screen as a file, with the same rows. The file
   separates its columns with commas and writes decimals with a dot. A spreadsheet in Spanish
   separates columns with semicolons, so opening the file with a double click puts each whole
   line in the first column: open it with *Data > From Text/CSV* instead, with a comma as the
   delimiter and a dot as the decimal separator.

If the days are not valid, nothing is asked and a message says why under the day at fault: under
*From* when the first day is missing, and under *To (included)* when the last day is missing, comes
before the first one or makes the period longer than 366 days. If the report or the file cannot be
loaded, the page says so: *Try again* reloads the report, and *Download CSV* can be chosen again; no
file is saved when the download fails.

## 🔍 Auditor (Web)

The menu shows *Audit log*, where you land. It is the only screen of this role: the address of any
other screen shows *No access*, with *Go to your home screen*, which leads back to the audit log. The
auditor only reads: nothing on the screen changes a record.

- **Audit log:** the same list as the administrator's (see [Administrator](#-administrator-web)),
  with the entries of the incidents: each status change, assignment, request for information and
  comment, with who made it and when, and whether a reason was given, never the reason, the team
  or the text of a comment.
  - It opens on the last 30 days, today included, with those days in *From* and *To*, and a note
    under the title says so. To see older entries, choose an earlier *From*: the *To* you see stays
    as it is, and the same happens with *From* when you choose a *To*. *Clear filters* goes back to
    the last 30 days.
  - *Show only this incident*, on a row about an incident, shows the whole history of that
    incident, from its creation, unless *From* or *To* is set; the chip *Incident* in the filter bar removes
    the filter.
  - An incident appears as its title, not as a link: the auditor cannot open its detail.
  - Filter by actions, including *Incident status changed*, *Incident assigned*, *Information
    requested* and *Comment added*, and by actor, as the administrator does.
  - The *Overview* above the list, with its figures and charts, is the same as the
    administrator's (see [Administrator](#-administrator-web)).

## 📝 Keeping This Guide Up to Date

A pull request that adds or changes a screen or an action updates its section here, removes its
`Planned` mark and, when a role has all its screens, changes its status in the summary (*When a pull
request is done* in the [contributing guide](../CONTRIBUTING.md)). Write what a user sees and does,
with the words of the screen. Leave out how it is built (the [development guide](development.md)),
what is planned (the [requirements](requirements.md)) and limits that another document owns, such
as the sign-in attempts (the [security guide](security.md)): link to them instead.
