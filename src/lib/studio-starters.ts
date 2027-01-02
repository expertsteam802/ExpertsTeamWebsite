import { detectAgentFramework, type AgentFramework } from "@/lib/framework-scaffolds";

export interface StudioStarter {
  id: string;
  label: string;
  prompt: string;
}

/** Ready first messages. People change the details, then press Build it. */
export const STUDIO_STARTERS: StudioStarter[] = [
  {
    id: "shop",
    label: "WhatsApp shop",
    prompt:
      "A shop page for my business. Show my products with a photo, name and price in RWF, a basket, and a button that sends the order to my WhatsApp number. Let people filter by category.",
  },
  {
    id: "restaurant",
    label: "Restaurant",
    prompt:
      "A website for my restaurant with the menu and prices, opening hours, photos, where to find us, and a button to book a table on WhatsApp.",
  },
  {
    id: "portfolio",
    label: "Portfolio",
    prompt:
      "A personal website that shows who I am, what I can do, my best projects with pictures, and an easy way to contact me.",
  },
  {
    id: "booking",
    label: "Bookings",
    prompt:
      "A booking page for my salon. People choose a service, a day and a free time, write their name and phone number, and the booking is sent to my WhatsApp.",
  },
  {
    id: "school",
    label: "School or church",
    prompt:
      "A website for our community with the latest news, a calendar of events, our team, photos, and a contact page.",
  },
  {
    id: "money",
    label: "Money tracker",
    prompt:
      "An app to track my income and spending. I add an amount with a category and a date, and see my balance, a chart for the month, and a list I can search. Keep everything saved on my device.",
  },
  {
    id: "quiz",
    label: "Quiz game",
    prompt:
      "A fun quiz game with questions, a timer, a score, sounds, and a result screen that I can share with friends.",
  },
  {
    id: "invite",
    label: "Event invitation",
    prompt:
      "A beautiful invitation page for an event with the date, a countdown, the place with a map link, photos, and a button for guests to confirm on WhatsApp.",
  },
];

/**
 * A framework is used only when the request asks for one or needs a server.
 * Everything else starts as a plain site: it opens at once, also on phones.
 */
export function chooseStarterFramework(prompt: string): AgentFramework {
  const named =
    /\b(?:svelte(?:kit)?|vue(?:\.js)?|tanstack|next\.?js|react(?:\.js)?|jsx|tsx|vite|node(?:\.js)? api|express api|rest api|backend api|backend service|three\.js|full.?stack|api routes?|server actions?|saas)\b/i;
  return named.test(prompt) ? detectAgentFramework(prompt) : "html";
}
