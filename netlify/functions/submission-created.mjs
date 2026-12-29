// Sends every verified Netlify form submission to Follow Up Boss as a new lead.
//
// Netlify runs this automatically after each verified form submission (spam is already
// filtered out). It posts to Follow Up Boss's Events API, which FUB says is the correct
// way for a custom website to send leads: it de-duplicates people by phone and email,
// and "General Inquiry" events trigger action plans and automations.
//
// Setup: in Netlify, add the environment variable FUB_API_KEY (Follow Up Boss, Admin, API).
// Without it, this function logs a warning and does nothing; email notifications still go out.

const FUB_URL = 'https://api.followupboss.com/v1/events';

export function buildEvent(payload) {
  const d = payload.data || {};
  const name = (d.name || '').trim();
  const [firstName, ...rest] = name.split(/\s+/);
  const club = (d.club || '').trim();
  const request = (d.request || 'Club Match').trim();
  const page = d.referrer || payload.site_url || 'countryclubdudes.com';

  // Clubs where one of the Dudes is the lead contact send "lead_for" (see LEAD_OWNER in build.js).
  const owner = (d.lead_for || '').trim();

  const details = [
    owner && `${owner} is the lead contact for this club (John helps).`,
    `Request: ${request}`,
    club && `Club page: ${club}`,
    d.focus && `What matters most: ${[].concat(d.focus).join(', ')}`,
    d.area && `Area: ${d.area}`,
    d.budget && `Home budget: ${d.budget}`,
    d.membership && `Membership: ${d.membership}`,
    d.message && `Message: ${d.message}`,
    `Page: ${page}`,
    d.consent && `Consent: ${d.consent}`,
  ].filter(Boolean);

  const tags = ['CCD Website', request];
  if (club) tags.push(`Club: ${club}`);
  if (owner) tags.push(`Lead for ${owner}`);

  return {
    source: 'countryclubdudes.com',
    system: 'CCD Website',
    type: 'General Inquiry',
    message: (owner ? `For ${owner}: ` : '') + (request === 'Membership fees and dues schedule' && club
      ? `Requested the current membership fees and dues schedule for ${club}.`
      : `Submitted the ${request} form${club ? ` on the ${club} page` : ''}.`),
    description: details.join('\n'),
    person: {
      ...(firstName ? { firstName } : {}),
      ...(rest.length ? { lastName: rest.join(' ') } : {}),
      ...(d.email ? { emails: [{ value: d.email.trim() }] } : {}),
      ...(d.phone ? { phones: [{ value: d.phone.trim() }] } : {}),
      tags,
    },
  };
}

export default async (req) => {
  const { payload } = await req.json();
  const key = process.env.FUB_API_KEY;
  if (!key) {
    console.warn('FUB_API_KEY is not set; lead not sent to Follow Up Boss.');
    return;
  }
  // "<name>-leads" forms are copies of a club-match lead, sent only for that person's email alert.
  // The club-match original already went to Follow Up Boss, so don't send it twice.
  if (/-leads$/.test(payload.form_name || '')) return;
  const d = (payload && payload.data) || {};
  if (!d.email && !d.phone) {
    console.warn(`Skipped ${payload.form_name} submission with no email or phone.`);
    return;
  }
  const res = await fetch(FUB_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}`,
    },
    body: JSON.stringify(buildEvent(payload)),
  });
  if (res.status === 204) console.warn('Follow Up Boss ignored the lead: the countryclubdudes.com lead source is archived in Lead Flow.');
  else if (!res.ok) console.error(`Follow Up Boss returned ${res.status}: ${await res.text()}`);
  else console.log(`Lead sent to Follow Up Boss (${res.status === 201 ? 'new person' : 'existing person updated'}).`);
};
