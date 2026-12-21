/**
 * Terms of Service and Privacy Policy.
 *
 * One file, shown by both clients: this copy and `mobile/src/lib/legal-content.ts`
 * are compared byte for byte by scripts/check-client-sync.mjs. They drifted
 * while they were kept in step by hand — the web gained an analytics section
 * the app never showed — and one product must not present two sets of terms.
 *
 * Every limit and every third party named here is one the code actually
 * enforces or talks to, so the document can be checked against the source
 * rather than taken on trust.
 */

export interface Clause {
  heading: string;
  body: string[];
}

export const CONTACT_EMAIL = 'support@virgo.ph';
export const LAST_UPDATED = '21 December 2026';

export const TERMS: Clause[] = [
  {
    heading: 'Using Virgo',
    body: [
      'Virgo is where photographers, videographers and other creatives keep and deliver their work, show it, and get hired: albums and client galleries, a feed of work, a jobs board, bookings, schedules and messages.',
      'You need an account. You are responsible for keeping your password to yourself and for what happens under your account.',
      'You must be old enough to enter a contract where you live.',
    ],
  },
  {
    heading: 'Your content stays yours',
    body: [
      'Every photo, video and audio file you upload remains yours. Uploading does not give us ownership of it.',
      'You grant us only the permission needed to run the service: to store your files, serve them back to you, deliver them to the people you share them with, and show what you choose to post — a showcase, your profile, a shelf — to the people it is posted to.',
      'We do not use your work to train models, and we do not sell it.',
    ],
  },
  {
    heading: 'Community rules',
    body: [
      'No harassment, threats, hate or impersonation, in messages, comments, profiles or anywhere else.',
      'Nothing sexual involving a minor, no intimate images shared without consent, and nothing that depicts the abuse of a person.',
      'Only upload or post work you hold the rights to. No spam, scams, fake job posts or fake bookings, and no malware or attempts to reach other accounts.',
      'There is no tolerance for objectionable content or abusive users. Any post, comment, profile or job can be reported, and anyone can be blocked. We review reports, and may remove content or suspend an account that breaks these rules, without notice for serious breaches.',
    ],
  },
  {
    heading: 'Showcases, profiles and shelves',
    body: [
      'A showcase you post appears in the feed and on your profile, with your name, for other Virgo users to see. They see a display copy, never your original file.',
      'Your profile is visible to other Virgo users once you publish it. Likes and comments are visible to other users too.',
      'Shelves are public: a shelf shows what you kept, and who made it, on your profile.',
      'Taking a showcase down removes it from the feed and your profile.',
    ],
  },
  {
    heading: 'Jobs, hiring and bookings',
    body: [
      'Job posts are visible to signed-in Virgo users. Applying, or sending a hire enquiry, shares your profile and your message with the other person.',
      'Virgo puts clients and creatives in touch. It is not a party to the work you agree, and it does not take or hold payment for it. A booking records what you both agreed; the rate and the terms are between you.',
    ],
  },
  {
    heading: 'Money',
    body: [
      'Money is a record you keep for yourself of what you earn and spend. Its totals, summaries and exports show what you entered, counted the way the screen says. They are not tax, legal or accounting advice.',
      'Virgo is not a BIR-registered book of accounts or invoicing system, and nothing in Money is an official receipt or an invoice. Issue your own registered invoices, and keep the records the law asks of you.',
    ],
  },
  {
    heading: 'Plans and limits',
    body: [
      'Virgo is free for now, with 15 GB of storage and 3 workspaces of up to 10 albums each.',
      'On an iPhone, paid plans are bought through the App Store and billed to your Apple Account. The price and what the plan includes are shown before you pay. A plan renews each month until you cancel it in your iPhone’s settings at least 24 hours before the period ends, and Apple handles the payment, refunds and cancelling.',
      'Elsewhere, paid plans are not on sale yet. When they are, the price and what it includes will be shown before you pay, and payment will be handled by PayMongo.',
      'Album limits are counted per workspace, not in total, and archived workspaces count towards the workspace limit. When you reach a limit, creating more is blocked until you delete something.',
      'Rewards and referral bonuses add to your limits. We may take back a bonus gained by abuse, such as referring accounts you made yourself.',
    ],
  },
  {
    heading: 'Client share links',
    body: [
      'A share link is a long, unguessable web address. It needs no account and no password.',
      'That means anyone holding the link can open it. Send links to the client they are meant for, and revoke a link when a shoot is finished.',
      'You choose exactly which files each link exposes. Revoking takes effect immediately.',
    ],
  },
  {
    heading: 'Collaborators',
    body: [
      'You can only invite people you are already connected with in the app, and they must accept the invitation before they gain access.',
      'A collaborator on a workspace can see its albums. You can remove them, or untick individual albums, at any time.',
    ],
  },
  {
    heading: 'Deleting things',
    body: [
      'Deleting an album or wiping your cloud media removes the files from storage. This cannot be undone, and we cannot recover them for you.',
      'Keep your own backup of anything you cannot afford to lose. Virgo is not a backup service.',
    ],
  },
  {
    heading: 'Availability',
    body: [
      'We aim to keep Virgo running but do not promise uninterrupted service. Maintenance, outages and faults happen.',
      'The service is provided as is. To the extent the law allows, we are not liable for lost profits, lost work, or indirect losses. Nothing here limits liability that cannot lawfully be limited.',
    ],
  },
  {
    heading: 'Changes and ending',
    body: [
      'You can stop using Virgo at any time, and delete your account in Settings, Account & security. Deleting it removes your files and what you posted, and cancels any paid plan bought from us. A plan bought through the App Store is billed by Apple, so cancel it in your iPhone’s settings too: deleting your Virgo account does not stop Apple charging for it.',
      'We may update these terms. If a change materially affects you, we will say so in the app before it takes effect.',
      'These terms are governed by the laws of the Republic of the Philippines.',
    ],
  },
];

export const PRIVACY: Clause[] = [
  {
    heading: 'What we collect',
    body: [
      'Account: your email address, your password (stored hashed) and your name. We use your email to run your account, and we may also email you about Virgo itself.',
      'What you do and where you work: your roles, and the city and province you give us after you sign up. They are shown on your profile, match you to jobs, place you in Nearby and put jobs near you first.',
      'We do not ask for your street or postal code. A street address given to an older version of Virgo is no longer used or shown to anyone, and will be deleted.',
      'Profile, if you add it: a photo, a cover photo, a bio, your title, studio, website, social handle, phone, and the area you work in.',
      'Content: the photos, videos and audio you upload; the albums, workspaces, events, reminders and messages you create; and the showcases, comments, likes, shelves, job posts, applications, enquiries and bookings you make.',
      'Safety: reports you make or that are made about you, and the people you have blocked.',
      'Device: a push notification token and the app version, so notifications reach the right phone.',
      'Sign-ins: the kind of device and the Virgo app or browser each session signed in from, such as "iPhone app" or "Chrome on Windows" — never your IP address — so you can see your devices and sign one out in Settings, and our support team can help you with it. When a new device signs in we email you, and that email says which country the sign-in came from; the country is read at that moment and not kept.',
      'Support: what you write to us when you ask for help, the screenshots and files you attach, and how you rated our answer. Our support team reads these to help you; the files you attach are deleted with your account.',
      'Location: the city you give us, and your device’s position only if you turn on your exact location. See below.',
    ],
  },
  {
    heading: 'What we do not collect',
    body: [
      'We do not collect your contacts, your photo library beyond the files you pick, your browsing outside Virgo, or advertising identifiers.',
      'There are no advertising SDKs and no advertising partners, and the mobile app has no third-party analytics. We do not sell your data.',
    ],
  },
  {
    heading: 'What other people see',
    body: [
      'Other Virgo users can find you by name and see your photo and roles, unless you turn name search off. Once you publish your profile, they can see it and what you post: showcases, comments, likes and shelves.',
      'Job posts are seen by signed-in users. Applications and hire enquiries are seen by the person they are sent to.',
      'A client you send a share link to sees only the files that link exposes.',
      'People using Nearby see the city you are placed in, or about how far away you are if you share your exact location — never a coordinate.',
      'Blocking someone hides you from each other across Virgo.',
    ],
  },
  {
    heading: 'Location',
    body: [
      'Nearby places you at the centre of the city you give us, or of your province when we cannot place the city. We work that out from our own list of places; your city is not sent to a mapping service. Other users see the name of that city and roughly how far it is.',
      'You appear in Nearby unless you hide yourself in Settings, Privacy. Hiding takes you out of everyone else’s results straight away, and you can still look around.',
      'Sharing your exact location is optional and off until you turn it on, and granting the operating system permission does not by itself turn it on. While it is on we store your position, rounded to about a kilometre, so we can calculate distances; other users are shown a distance in whole kilometres and never a coordinate. A position over 30 days old stops counting, and your city is used instead.',
      'Turning your exact location off erases the stored position immediately; you are placed by your city again.',
      'The same city, or your exact location while it counts, is used to put jobs near you first on the jobs board.',
    ],
  },
  {
    heading: 'Messages',
    body: [
      'Messages are stored so they can be delivered and read later. They are not end-to-end encrypted, which means we are technically able to access them; we do not read them except where we must to investigate abuse or comply with the law.',
      'Deleting a message for everyone clears its text from our database. Deleting it for yourself hides it from your view only.',
      'Read receipts are recorded so the sender can see whether a message was opened.',
    ],
  },
  {
    heading: 'Money',
    body: [
      'If you use Money, we store the income and expenses you record: amounts, the tax a client withheld, dates, categories, who paid or was paid, how, reference numbers, notes, and any receipt you attach.',
      'Only you can see them. They are not shared with your collaborators, with the other side of a booking, or with anyone else on Virgo; our support team cannot open them, and they are not used for analytics.',
      'Receipts are stored privately and do not count against your storage. A receipt you remove, or the receipt of an entry you delete, is deleted within a day.',
      'An export is made when you ask for it and is not kept. Its download link works for five minutes.',
      'Entries you log with no connection are kept on your phone until they reach us.',
    ],
  },
  {
    heading: 'Product analytics',
    body: [
      'On the web app, we use PostHog to count how the product is used — which pages are opened, and whether things like posting a job or confirming a booking actually get finished. The mobile app sends nothing to PostHog.',
      'It records the page you are on, a small set of named actions, and your account id. It does not record your name, your email, your messages, your files, or anything you type.',
      'Session recording and automatic click capture are both switched off. Those features would capture the contents of your screen — client galleries, chat, rates — and that is not something we are willing to send anywhere.',
      'If your browser sends a Do Not Track signal, we do not record anything at all.',
      'Our public web pages count visits without keeping your IP address or browser details.',
    ],
  },
  {
    heading: 'Who else touches your data',
    body: [
      'Backblaze B2 stores your uploaded files, served through a Cloudflare content network.',
      'Expo delivers push notifications. The notification title and a preview of the message pass through their service.',
      'SMTP2GO sends our emails — confirmations, password resets and notices — so your email address and the email pass through their service.',
      'Apple takes payment for plans bought on an iPhone through the App Store. We receive the plan, the price, its renewal dates and an id for the purchase, never your card or Apple Account details.',
      'PayMongo will take payment for paid plans bought elsewhere. Your card details go to them, not to us; we keep the plan, the amount and whether it is paid.',
      'PostHog receives the web usage events described above.',
      'These providers process data on our instructions. We do not sell your data to anyone, and there are no advertising partners.',
    ],
  },
  {
    heading: 'How long we keep it',
    body: [
      'Content stays until you delete it. Deleting removes it from Virgo immediately. A locked copy of stored files, kept only to recover from a disaster, holds a deleted file for up to 31 days before it is erased.',
      'Past calendar events are deleted 30 days after their date.',
      'Deleting your account removes your account and your content. Reports, and what we decided about them, are kept afterwards, so an account removed for abuse cannot simply start again. Some records may persist briefly in backups before they age out.',
    ],
  },
  {
    heading: 'Your choices',
    body: [
      'Turn name search off in Settings, Privacy, so only someone with your exact email can find you.',
      'Hide yourself from Nearby in Settings, Privacy.',
      'Turn your exact location off at any time, which also erases the stored position.',
      'Turn push off for a device in Settings, Privacy.',
      'Wipe every file you have uploaded in Settings, Storage & plan, Sync & Storage.',
      'Export your money entries as a spreadsheet from Money.',
      'Delete your account in Settings, Account & security.',
      'To request a copy of your data, email us.',
    ],
  },
  {
    heading: 'Security',
    body: [
      'Passwords are stored hashed, never in readable form. Traffic between the app and our servers is encrypted in transit.',
      'You can add a second sign-in step, a code sent to your email, in Settings.',
      'No system is perfectly secure. If a breach affects you, we will tell you.',
    ],
  },
];
