import { CONTACT_EMAIL, DEVELOPER_NAME, GOOGLE_CLIENT_IDS } from './config.js';

// The one copy of the privacy policy: the app and the public web page both use it.
// Change POLICY_VERSION whenever the meaning changes; it is saved with each
// permission, to show what the adult agreed to.
export const POLICY_VERSION = '2026-12-26';

const contact = CONTACT_EMAIL
  ? `Email ${CONTACT_EMAIL} with any privacy question or request.`
  : 'Contact details have not been added yet.';

export const POLICY = {
  title: 'Virta Go privacy policy',
  updated: POLICY_VERSION,
  sections: [
    {
      heading: 'Who we are',
      text: [
        `Virta Go is an app that helps autistic children and teens with daily routines and social skills. It is provided by ${DEVELOPER_NAME || 'the Virta Go developer'}.`,
        contact,
      ],
    },
    {
      heading: 'Who can use it',
      text: [
        'A parent, guardian or tutor (the "adult") creates an account and then adds a child. Children cannot create their own account.',
        'The adult must confirm that they are the parent or legal guardian, or have that person\'s permission, before a child is added.',
      ],
    },
    {
      heading: 'What we collect',
      text: [
        'About adults: name, email address and password. If notifications are turned on, also a code that identifies the device.',
        ...(GOOGLE_CLIENT_IDS.length > 0
          ? ['Google sign-in: adults can choose to sign in with Google. Google then tells us their name, email address and a Google account number. We do not get their Google password. Children do not use Google sign-in.']
          : []),
        'About children: the name the adult enters (a nickname is fine), chosen picture, login code and PIN, timetable, tasks, rewards, stars, diary entries and display settings.',
        'AI chat: the messages the child types or speaks, only if the adult turns the chat on.',
        'Passwords and PINs are stored in scrambled form, so we cannot read them.',
        'We do not ask for location, contacts or photos. We do not show ads or sell data.',
      ],
    },
    {
      heading: 'AI chat',
      text: [
        'Virtinha and Virtinho are AI characters, not people. Their replies are written by a computer and can be wrong.',
        'When a child sends a message, it goes through our server to Anthropic, the company whose AI writes the reply, together with up to 10 earlier messages. We do not add the child\'s name, but a child may type personal details themselves.',
        'Chats are saved on the device, not on our server. They stay there until the child starts a new chat or the app is removed.',
        'If a child reports a reply, we save that reply and the message before it, so an administrator can check it.',
        'The adult can turn the chat off at any time on the child\'s page.',
      ],
    },
    {
      heading: 'Microphone',
      text: [
        'The microphone is used only while the child is using the microphone button in the chat. The device\'s speech service, often provided by Google, turns the speech into text. We do not receive or save the recording.',
      ],
    },
    {
      heading: 'Who can see the data',
      text: [
        'The child\'s adult can see the child\'s timetable, tasks, rewards, stars and diary. Virta Go administrators can also access this data to run the service.',
        'Companies that help us run the app: Render (servers and storage), Anthropic (AI chat) and Google (notifications to adults, which can include a child\'s name and task, and speech recognition on many devices).',
        'Some videos may be shown from YouTube, which is run by Google and may collect data when a video is opened.',
        'We may also share data if the law requires it.',
      ],
    },
    {
      heading: 'How long we keep it',
      text: [
        'We keep account data until the account is deleted. Copies in backups may remain for a limited time after that.',
        'To prevent password guessing, the server briefly remembers scrambled internet addresses. These are not saved to our database.',
      ],
    },
    {
      heading: 'Deleting data',
      text: [
        'Adults can delete one child, or their whole account, in the app. Deleting an adult\'s account also deletes every child they added, with their diaries, tasks and stars. This cannot be undone.',
        'You can also delete an account without the app, on our account deletion web page.',
      ],
    },
    {
      heading: 'Your choices and rights',
      text: [
        'Depending on where you live, you may have the right to see, correct, delete or get a copy of your data or your child\'s data, and to withdraw permission. Contact us to ask.',
      ],
    },
    {
      heading: 'Not a medical device',
      text: [
        'Virta Go is not a medical device and does not diagnose, treat, cure or prevent any medical condition. Please talk to a health professional for medical advice.',
      ],
    },
    {
      heading: 'Changes',
      text: ['If we change this policy, we will update it here and change the date at the top.'],
    },
  ],
};

const escapeHtml = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const page = (title, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body{font:1.05rem/1.6 system-ui,sans-serif;max-width:42rem;margin:0 auto;padding:1.5rem;color:#1e293b;background:#fff}
h1{line-height:1.2}h2{margin-top:2rem;font-size:1.2rem}a{color:#1d4ed8}
label{display:block;margin:1rem 0;font-weight:600}
input[type=email],input[type=password]{display:block;box-sizing:border-box;width:100%;min-height:2.75rem;margin-top:.3rem;padding:0 .8rem;font:inherit;border:1px solid #64748b;border-radius:.6rem}
button{min-height:2.75rem;padding:0 1.2rem;font:inherit;font-weight:600;color:#fff;background:#b91c1c;border:0;border-radius:.6rem}
button:disabled{opacity:.5}
</style>
</head>
<body>
${body}
</body>
</html>`;

export const privacyPage = page(
  POLICY.title,
  `<h1>${escapeHtml(POLICY.title)}</h1>
<p>Last updated: ${POLICY.updated}</p>
${POLICY.sections
  .map((s) => `<h2>${escapeHtml(s.heading)}</h2>\n${s.text.map((p) => `<p>${escapeHtml(p)}</p>`).join('\n')}`)
  .join('\n')}
<p><a href="/delete-account">Delete an account</a></p>`
);

export const deleteAccountPage = page(
  'Delete your Virta Go account',
  `<h1>Delete your Virta Go account</h1>
<p>This is for parents, guardians, tutors and administrators. You do not need the app.</p>
<p><strong>What is deleted:</strong> your account and every child you added, including their timetables, tasks, rewards, stars and diaries. This happens straight away and cannot be undone. Copies in backups may remain for a limited time.</p>
<p><strong>To delete only one child:</strong> open the child's page in the app and choose "Delete this child".</p>
<form id="f">
<label>Email<input type="email" id="email" autocomplete="email" required></label>
<label>Password<input type="password" id="password" autocomplete="current-password" required></label>
<label><input type="checkbox" required> I understand that this cannot be undone.</label>
<button id="go">Delete my account</button>
</form>
<p id="result" role="status"></p>
<h2>Forgotten your password?</h2>
<p>${escapeHtml(CONTACT_EMAIL ? `Email ${CONTACT_EMAIL} from the address you registered with and ask us to delete your account.` : contact)}</p>
<p><a href="/privacy">Privacy policy</a></p>
<script>
const form = document.getElementById('f');
const result = document.getElementById('result');
async function send(method, url, body, token) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body),
  });
  const data = res.status === 204 ? null : await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = document.getElementById('go');
  const password = document.getElementById('password').value;
  button.disabled = true;
  result.textContent = 'Please wait...';
  try {
    const { token } = await send('POST', '/api/auth/login', { email: document.getElementById('email').value, password });
    await send('DELETE', '/api/auth/me', { password }, token);
    form.remove();
    result.textContent = 'Your account has been deleted.';
  } catch (err) {
    result.textContent = err.message || 'Something went wrong. Please try again.';
    button.disabled = false;
  }
});
</script>`
);
