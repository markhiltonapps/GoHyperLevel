import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { helpWords, rankHelp } from '../server/modules/agent-ops-tools.js';

// The assistant's "how do I …" search over docs/ (docs/agent.md#app-help): user guides must win over developer pages.
const parts: { doc: string; heading: string; head: string; body: string }[] = [];
for (const f of readdirSync('docs').filter((f) => f.endsWith('.md') && !/\.(de|es)\.md$/.test(f))) {
  for (const part of readFileSync(`docs/${f}`, 'utf8').split(/\n(?=#{1,3}\s)/)) {
    const heading = part.match(/^#{1,3}\s+(.+)/)?.[1]?.trim() ?? f;
    parts.push({ doc: f.slice(0, -3), heading, head: heading.toLowerCase(), body: part.toLowerCase() });
  }
}
const top = (q: string) => rankHelp(parts, helpWords(q)).sort((a, b) => b.score - a.score)[0];

describe('app help ranking', () => {
  it('drops filler words and plural s', () => {
    expect(helpWords('How do I start the meeting rooms?')).toEqual(['start', 'meeting', 'room']);
  });
  it.each([
    ['meeting rooms', 'team-chat', 'Meetings: video calls and meeting rooms'],
    ['how do I start a video meeting on my phone', 'team-chat', 'Meetings: video calls and meeting rooms'],
    ['video call', 'team-chat', 'Meetings: video calls and meeting rooms'],
    ['how do I change my profile picture', 'profile', 'Change your profile picture (avatar, photo) or your display name'],
    ['edit my display name', 'profile', 'Change your profile picture (avatar, photo) or your display name'],
    ['where is the tools menu', 'navigation', 'Tools menu'],
    ['what do the buttons in the top bar do', 'navigation', 'Top bar'],
    ['where did the agency tabs go', 'navigation', 'Agency: five groups instead of a row of tabs'],
    ['what is a page in the left menu for', 'navigation', 'Left menu: headings and hover hints (what each page is for)'],
    ['invite a customer to a video call', 'team-chat', undefined],
    ['schedule the assistant every monday', 'agent', 'Scheduled jobs'],
    ['connect instagram messages', 'meta-channels', undefined],
    ['schedule a meeting', 'team-chat', 'Schedule a meeting'],
    ['turn off this call is being recorded announcement', 'telephony', 'Phone call transcripts and summaries (who said what)'],
    ['move the phone keypad out of the way', 'telephony', 'Call from your computer (like a web or video call)'],
    ['how do I record a meeting', 'team-chat', 'Record a meeting: video recording, transcript and AI meeting notes (summary, action items)'],
    ['record video call', 'team-chat', 'Record a meeting: video recording, transcript and AI meeting notes (summary, action items)'],
    ['transcript of the video call', 'team-chat', 'Record a meeting: video recording, transcript and AI meeting notes (summary, action items)'],
    ['update available reload new version', 'app', 'New version available: the “Reload” prompt (app updates)'],
    ['where can I watch past meetings again', 'team-chat', 'Recordings tab: watch past recorded meetings again, read the transcript and the summary'],
    ['list of my recorded meetings', 'team-chat', 'Recordings tab: watch past recorded meetings again, read the transcript and the summary'],
    ['share an mp4 video in a meeting', 'team-chat', undefined],
    ['what happens after the meeting ends', 'team-chat', 'After the meeting ends: the recording opens for you, a thank-you for everyone else'],
    ['the summary could not be written', 'team-chat', undefined],
    ['ask the assistant about what was said in my meetings', 'team-chat', 'Ask the AI assistant about your meetings (search all recordings)'],
    ['how do my employees connect their own mailbox', 'mailbox-sync', 'Every person on the team connects their own mailbox'],
    ['connect my gmail through composio', 'mailbox-sync', 'Connect through Composio (no Google or Microsoft app needed)'],
    ['connect my facebook page to the social planner', 'social-planner', 'Channels through Composio'],
    ['post to linkedin through composio', 'social-planner', 'Channels through Composio'],
    ['summary for a sales call or job interview', 'team-chat', 'Meeting types: the right summary for a sales call, job interview or team meeting'],
    ['name bar on the video in a meeting', 'team-chat', 'How the meeting room looks: name bars, frames and studio background'],
    ['kicked out of the meeting connection lost', 'team-chat', 'In the meeting: raise hand, reactions, chat, send and share files'],
    ['how do I send a private message to one person', 'team-chat', 'The chat screen: Chats, Channels and a private message (direct message) to one person'],
    ['can I share my screen and keep my camera on', 'team-chat', 'In the meeting: raise hand, reactions, chat, send and share files'],
    ['how do I set up email so meeting invitations are sent', 'channels', 'Set up email sending (Resend), step by step – so invitations, reminders and messages really go out'],
    ['how do I add an agenda to a meeting invite and preview the email', 'team-chat', 'Schedule a meeting'],
    ['where can I search all the guides of the app', 'help-center', undefined],
    ['open the help center', 'help-center', undefined],
    ['is there a guided tour that shows me how to schedule a video meeting', 'team-chat', undefined],
    ['how do I delete a sub-account and see the activity log of all my sub accounts', 'saas', undefined],
    ['is there a ready made quote calculator or coupon wheel app I can put on my website', 'ai-studio', 'Library'],
    ['where do the leads from my app builder app go', 'ai-studio', 'Collecting leads from App Builder apps'],
    ['how do I register for 10DLC', 'ten-dlc', undefined],
    ['how do I preview a quote before sending it', 'sales', 'Preview, PDF and link (see your quote before it goes out)'],
    ['download a quote as PDF to attach to my own email', 'sales', 'Preview, PDF and link (see your quote before it goes out)'],
    ['how do I show monthly fees as price cards on a quote', 'sales', 'Preview, PDF and link (see your quote before it goes out)'],
    ['does the customer get a signing certificate when they sign a quote', 'sales', 'Signed PDF and certificate of completion (proof of the e-signature)'],
    ['how do I make a contact list for everyone in Texas', 'sales', 'Smart Lists'],
    ['how do I stop a follow-up workflow when the customer replies', 'workflow-actions', 'Stop when the contact replies'],
  ['appointment confirmation email in English', 'booking', 'Confirmation and reminder e-mails in English'],
  ['how many leads did my AI agent get', 'ai-assistant', 'AI agent performance'],
  ['kanban board for contacts', 'sales', 'Contacts board view'],
    ['how do I make a UTM link for a Facebook post', 'email-marketing', 'Trigger links with UTM parameters (link builder)'],
    ['approve google review replies for my customers', 'reputation', undefined],
    ['auto post replies to 5 star google reviews', 'reputation', undefined],
    ['customer consent to reply to google reviews', 'reputation', undefined],
    ['google has not approved api access for reviews', 'reputation', undefined],
    ['how do I set up google review replies for a new customer step by step', 'reputation', 'Step by step: set up Google review replies and take on your first customer'],
    ['customer leaves remove agency manager access google business profile', 'reputation', undefined],
    ['how do I send an email to a contact', 'team-inbox', 'Send an email (or text) to a contact from the contact page'],
    ['email a client so it is logged on the contact', 'team-inbox', 'Send an email (or text) to a contact from the contact page'],
    ['how do I add an attachment to an email to a contact', 'team-inbox', undefined],
    ['set up my email signature', 'team-inbox', undefined],
    ['my text messages to US numbers are not delivered', 'ten-dlc', undefined],
    ['A2P registration for texting', 'ten-dlc', undefined],
    ['how much does the texting registration cost', 'ten-dlc', 'Fees: what the texting registration costs (price)'],
    ['email me when a customer sends a wish or bug report', 'bug-reports', 'E-mail for every new wish, bug report and question'],
    ['where do I find the saas plans', 'saas', undefined],
    ['how do I top up my prepaid balance', 'saas', 'Prepaid balance: top-ups, monthly gift, automatic top-up'],
    ['how can my clients buy phone numbers through my twilio account', 'saas', 'Phone numbers, texts and email for your clients (pass-through)'],
    ['charge a client 1.99 a month for a phone number', 'saas', 'Phone numbers, texts and email for your clients (pass-through)'],
    ['how do I move all my files from my old library into the library', 'library', 'Import a file list (move a whole library)'],
    ['how long will my balance last', 'saas', 'Prepaid balance: top-ups, monthly gift, automatic top-up'],
    ['set my profit margin on a plan', 'saas', 'Building a plan: step-by-step setup, profit goal and prices'],
    ['sell AI call minutes to my clients with a markup', 'saas', 'Building a plan: step-by-step setup, profit goal and prices'],
    ['how do I get the frosted glass look', 'theming', 'Calm look: frosted glass and buttons that react to the mouse'],
    ['turn off the button animations', 'theming', 'Calm look: frosted glass and buttons that react to the mouse'],
    ['moving video background for my meeting', 'team-chat', 'Moving background: a video (MP4) or animated GIF behind you'],
    ['appearance styles look the same in room mode', 'theming', 'Calm look: frosted glass and buttons that react to the mouse'],
    ['set up the Twilio ISV partner profile for my agency', 'ten-dlc', 'For agencies: the Twilio partner (ISV) profile'],
    ['are the ready made form templates in spanish or english', 'forms', 'Templates'],
    ['how do I switch my microphone or headset in a meeting', 'team-chat', 'In the meeting: raise hand, reactions, chat, send and share files'],
    ['can I use a video or animated gif as my meeting background', 'team-chat', 'Moving background: a video (MP4) or animated GIF behind you'],
    ['how do I change the video quality in a meeting', 'team-chat', 'Change the video quality in a meeting: sharper (HD, Full HD) or smoother video'],
    ['can I move my camera bubble when I share my screen', 'team-chat', 'Your camera bubble while sharing your screen: move it, make it bigger or smaller'],
    ['can a guest add their picture and company logo when joining a meeting', 'team-chat', 'Guests joining a meeting: a guest\'s own picture, company and logo'],
    ['get my company logo automatically from my website', 'profile', 'Company name and company logo on your meeting name bar'],
    ['add my company logo to my name in meetings', 'profile', 'Company name and company logo on your meeting name bar'],
    ['where are the files shared in team chat', 'team-chat', 'Files shared in the chat'],
    ['share a file with my team', 'team-chat', 'Files shared in the chat'],
    ['chat with my teammates', 'team-chat', undefined],
    ['how do I mute someone in a meeting', 'team-chat', 'Run the meeting as host: mute people, waiting room, lock, remove'],
    ['waiting room for guests', 'team-chat', 'Run the meeting as host: mute people, waiting room, lock, remove'],
    ['how to raise my hand in a video call', 'team-chat', 'In the meeting: raise hand, reactions, chat, send and share files'],
    ['send a file during the video call', 'team-chat', 'In the meeting: raise hand, reactions, chat, send and share files'],
    ['how do I blur my background in a video call', 'team-chat', 'Background: blur or replace your background (virtual background) in a video call'],
    ['upload a background picture for meetings', 'team-chat', 'Background: blur or replace your background (virtual background) in a video call'],
    ['plan a video call with a customer next week', 'team-chat', 'Schedule a meeting'],
    ['log calls on the contact', 'telephony', 'Call log on the contact'],
    ['call a customer from the contact', 'telephony', 'Call log on the contact'],
    ['call from my computer like a teams call', 'telephony', 'Call from your computer (like a web or video call)'],
    ['make phone calls from my pc with a headset', 'telephony', 'Call from your computer (like a web or video call)'],
    ['where do i see the transcript of my call', 'telephony', 'Phone call transcripts and summaries (who said what)'],
    ['who said what on the phone call summary', 'telephony', 'Phone call transcripts and summaries (who said what)'],
  ])('"%s" finds %s', (q, doc, heading) => {
    const hit = top(q);
    expect(hit.doc).toBe(doc);
    if (heading) expect(hit.heading).toBe(heading);
  });
});
