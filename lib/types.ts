export const protocol = 3;

export type Decision = "accept" | "reject";
export type Review = {
  spy: string;
  location: string;
  guess: string;
  eligible: number;
  submitted: number;
  canJudge: boolean;
  myDecision?: Decision;
};

// "guess" is reserved for older, untimed rooms during the Pages rollout.
export type Phase = "lobby" | "deal" | "talk" | "vote" | "guess" | "review" | "result";
export type Card = { spy: true } | { spy: false; location: string };
export type Tally = {accused: string | null; counts: Record<string, number>};
export type Result = Tally & {
  spy: string;
  location: string;
  guess?: string;
  review?: { accepted: number; rejected: number };
  reason: "caught" | "guess" | "time" | "finalTwo";
  winner: "spy" | "group";
};
export type View = {
  code: string;
  round: number;
  revision: number;
  host: string;
  me: string;
  phase: Phase;
  minutes: number;
  remainingMs?: number;
  ballot: number;
  calledBy?: string;
  runoff?: string[];
  lastVote?: Tally;
  mySpy?: boolean;
  players: Array<{id: string; name: string; away: boolean; seen: boolean; voted: boolean; out: boolean}>;
  seen: number;
  voted: number;
  card?: Card;
  myVote?: string;
  first?: string;
  canClaim: boolean;
  review?: Review;
  result?: Result;
  // Legacy response fields.
  elapsed?: number;
  caught?: string;
  locations?: string[];
};
export type Action = "create" | "join" | "state" | "duration" | "start" | "peek" | "seen" | "vote" | "cast" | "guess" | "judge" | "reset" | "remove" | "leave" | "claim";
export type Command = {action: Action; token: string; protocol?: number; code?: string; round?: number; revision?: number; ballot?: number; target?: string; name?: string};
