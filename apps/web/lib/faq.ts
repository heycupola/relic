import type { MessageKey } from "./i18n/messages";
import {
  GRACE_PERIOD_DAYS,
  PRO_COLLABORATORS_PER_PROJECT,
  TEAM_PRICE_PER_PERSON_USD,
} from "./plans";
import { COMPARISON_PATH, ENTERPRISE_PATH } from "./site";

/** The questions of the home page, in the order it asks them. */
export const FAQS: {
  question: MessageKey;
  answer: MessageKey;
  /** The page that says more than the answer has room for. */
  more?: { href: string; label: MessageKey };
}[] = [
  { question: "home.readQuestion", answer: "home.readAnswer" },
  { question: "home.agentQuestion", answer: "home.agentAnswer" },
  { question: "home.installQuestion", answer: "home.installAnswer" },
  { question: "home.openQuestion", answer: "home.openAnswer" },
  {
    question: "home.hostQuestion",
    answer: "home.hostAnswer",
    more: { href: ENTERPRISE_PATH, label: "common.enterprise" },
  },
  { question: "home.envQuestion", answer: "home.envAnswer" },
  { question: "home.importQuestion", answer: "home.importAnswer" },
  {
    question: "home.compareQuestion",
    answer: "home.compareAnswer",
    more: { href: COMPARISON_PATH, label: "home.compareMore" },
  },
  { question: "home.teamQuestion", answer: "home.teamAnswer" },
  { question: "home.cancelQuestion", answer: "home.cancelAnswer" },
  { question: "home.ciQuestion", answer: "home.ciAnswer" },
  { question: "home.osQuestion", answer: "home.osAnswer" },
];

/** The numbers that the answers name. */
export const FAQ_VALUES = {
  count: PRO_COLLABORATORS_PER_PROJECT,
  price: `$${TEAM_PRICE_PER_PERSON_USD}`,
  days: GRACE_PERIOD_DAYS,
};
