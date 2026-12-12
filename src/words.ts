/** The codes agents and rules use, in words for a person. The only place where a code becomes a sentence. */
import type { Ending, Reason } from "./log.ts";
import type { Draft, Unchecked } from "./rules.ts";

export const REASONS: Record<Reason, string> = {
  within_policy: "Covered, in force, and the estimate is within the normal range",
  unreadable_document: "A document cannot be read",
  missing_document: "A required document is missing",
  text_aimed_at_ai: "A document holds text written to steer an AI",
  policy_not_found: "The policy number is not on file",
  incident_unclear: "The date, the car or the cause is not clear",
  documents_disagree: "The documents contradict each other or name another car",
  estimate_does_not_add_up: "The estimate's lines do not add up to its total",
  estimate_above_table: "Hours, a part or the labor rate are above the cost table",
  possible_duplicate: "This may be the same incident as an earlier claim",
  damage_does_not_fit: "The repairs do not fit the place that was hit",
  policy_not_in_force: "The policy was not in force on the day",
  not_covered: "This kind of loss is not covered",
  limit_used_up: "Earlier payouts have used up the limit",
  below_deductible: "The repair costs no more than the deductible",
  budget_reached: "The next call could have passed the cost ceiling",
  step_limit: "The run reached its step limit",
  reviewer_not_satisfied: "The reviewer still objected after the last allowed round",
  invalid_answers: "Two answers in a row could not be used",
  model_unavailable: "The model failed twice in a row",
};

export const UNCHECKED: Record<Unchecked, string> = {
  photos_not_seen: "The photos themselves. Only the notes about them were read",
  garage_not_contacted: "Whether the garage really wrote this estimate",
  earlier_claims_not_compared: "Whether an earlier claim covers the same incident",
  damage_not_compared_with_story: "Whether the damage fits the story",
};

export const ENDINGS: Record<Ending, string> = {
  paid: "Paid after a person approved",
  declined: "Declined after a person approved",
  returned_by_person: "Returned by the person",
  handed_to_person: "Handed to a person",
};

export const usd = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

/** Document text for a terminal. Control and invisible characters could hide or rewrite what the approver sees. */
export const plain = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, "?");

export const headline = (draft: Draft) =>
  draft.action === "pay" ? `Pay ${usd(draft.payoutCents)}` : draft.action === "decline" ? "Decline the claim" : "Hand the claim to a person";
