/**
 * The demo network: the fixture graph (graph.ts) plus about forty more people, so almost any request
 * finds someone two edges away. Every row is isFixture and labeled in the UI. Dev and local demos
 * only: production never reads is_fixture rows.
 *
 * REAL PEOPLE (with their consent, per Wajeeh, 2026-12-05): the sender, the five friends, Angela and
 * Ricky are real. Their names and bios come only from their own public Instagram bios (fetched once
 * with HikerAPI on 2026-12-05), what Wajeeh told us, or Stan's public blog (Ricky). Jay's account is
 * private, so his entry holds only what Wajeeh said. Real-to-real links are real: Sunny and Angela
 * both work on Oro; Jay and Ricky both work at Stan. Everyone else (the friends' crowds and the
 * Instagram accounts they "mutually follow") is invented demo data, labeled as such.
 *
 * Swap it for real people by signing them up (their profiles and friendships replace these), or
 * by editing the lists below. Tests keep using graph.ts, which this file only extends.
 *
 *   Wajeeh Alam ── James Hong ─ Yuki, Alex, Ravi, Ola, Sasha (+ the graph.ts people)
 *              ├── Jay Chopra (Stan) ─ Ricky Patel (Stan, real), Mei, Sean, Ana, Ivy, Theo (+ graph.ts) ┄┄ IG: kai, rowan
 *              ├── Sunny Wu (Oro) ─ Angela (Oro, real), Aisha, Leo, Zara, Ben, Nadia, Theo, Isla, Lucia, Noor, Ryan, Chloe
 *              │                                    ┄┄ IG: dana.edits, 35mm.oli, threads.by.tess, kofi.makes.beats
 *              ├── Lucas Vu ─ Marcus, Chloe, Dev, Lina, Jordan, Mateo, Grace, Kenji, Omari, Jake, Karim
 *              │                                    ┄┄ IG: erin.runs.far, wall.rat.wes, nate.buckets, lu.plays.footy
 *              └── Fiona ─ Ethan, Rina, Samir, Olivia, Tom, Amara, Felix, Hana, Elena, Bea
 *                                                   ┄┄ IG: arjun.ships, june.designs.ux, ml.with.mo, fin.with.fatima
 *
 * Interests and bios repeat each idea in a few word forms ("running", "runner", "run club")
 * because local matching is by keyword.
 */
import type { ExternalProfile, Friendship, Profile, SocialEdge } from "../contracts";
import { FIXTURE_BLOCKS, FIXTURE_EXTERNAL_PROFILES, FIXTURE_FRIENDSHIPS, FIXTURE_IDENTITIES, FIXTURE_NOW, FIXTURE_PROFILES, FIXTURE_SOCIAL_EDGES } from "./graph";

const person = (id: string, displayName: string, interests: string[], bio: string): Profile => ({
  id,
  authUserId: null,
  displayName,
  bio,
  interests,
  goals: "",
  instagramHandle: null,
  discoverable: true,
  deliveryOptIn: true,
  isFixture: true,
  createdAt: FIXTURE_NOW,
});

/** A real person (see the header): same shape, with their real Instagram handle. */
const real = (id: string, displayName: string, instagramHandle: string | null, interests: string[], bio: string): Profile => ({
  ...person(id, displayName, interests, bio),
  instagramHandle,
});

/** graph.ts people who are real in the demo (graph.ts itself stays synthetic for the tests). */
const REAL_OVERRIDES: Record<string, Pick<Profile, "displayName" | "bio" | "interests" | "instagramHandle">> = {
  demo_sender: {
    displayName: "Wajeeh Alam",
    bio: "CS at Waterloo. Daily reels about uni life. Building Oro, and Goose at HackAI Toronto.",
    interests: ["computer science", "waterloo", "content creation", "reels", "uni life", "startups", "oro", "building weird things"],
    instagramHandle: "wajeehalam._",
  },
  demo_friend_a: {
    displayName: "James Hong",
    bio: "Computing and Financial Management at Waterloo, class of '27. Building Goose at HackAI Toronto.",
    interests: ["finance", "computing and financial management", "waterloo", "hackathons", "software"],
    instagramHandle: "jameshjs85",
  },
  demo_friend_b: {
    displayName: "Jay Chopra",
    bio: "Works at Stan, the creator store platform.",
    interests: ["stan", "creator economy", "startups", "software projects"],
    instagramHandle: null, // private account
  },
};

const MORE_PROFILES: Profile[] = [
  // The sender's three other friends (intermediaries). Real people: see the header.
  real("demo_friend_c", "Sunny Wu", "imsunnywu", ["tech", "fashion", "student life", "content creation", "digital creator", "oro", "startups", "waterloo", "computer science", "business"], "Waterloo CS/BBA. Digital creator: tech, fashion and student life. Building Oro (askoro.now) and The Pink Stairs."),
  real("demo_friend_d", "Lucas Vu", "bigmanvu", ["meeting new people", "hackathons", "software", "anime"], "Strangers are just friends you never met before. Building Goose at HackAI Toronto."),
  real("demo_friend_e", "Fiona", "fion3r", ["toronto", "yoga", "meeting new people"], "Toronto tomfoolery."),

  // Real people two edges away.
  real("demo_real_angela", "Angela", "barsoapang", ["startups", "founder", "building", "oro", "shopify", "tesla", "software engineering", "storytelling", "san francisco"], "Building cool things and collecting stories. Founder of Oro (askoro.now), previously Tesla and Shopify. San Francisco and Toronto."),
  real("demo_real_ricky", "Ricky Patel", "rickybuildinginpublic", ["creator economy", "building in public", "content creation", "digital creator", "software engineering", "engineering", "stan"], "Head of Engineering at Stan. Engineer in creator mode, learning the creator journey one post at a time and working on creator struggles."),

  // James H's games crowd.
  person("demo_p_yuki", "Yuki S", ["anime", "manga", "cosplay", "japanese"], "Anime club exec. Sews cosplay for every convention and reads manga between classes."),
  person("demo_p_alex", "Alex R", ["chess", "board games", "puzzles", "speedcubing"], "Chess club regular, rated 1800 online. Solves a Rubik's cube in under 20 seconds."),
  person("demo_p_ravi", "Ravi N", ["esports", "valorant", "competitive gaming", "streaming"], "Plays Valorant for the campus esports team. Streams on Twitch most nights."),
  person("demo_p_ola", "Ola D", ["theatre", "improv", "musicals", "acting", "singing"], "Improv troupe member and musical theatre kid. Always looking for scene partners."),
  person("demo_p_sasha", "Sasha V", ["coffee", "cafes", "latte art", "matcha"], "Barista who reviews every cafe in the city. Practising latte art one heart at a time."),

  // Jay Chopra's software crowd.
  person("demo_p_mei", "Mei C", ["web development", "react", "open source", "hackathons"], "Web developer and open source contributor. Has a hackathon team, needs one more coder."),
  person("demo_p_sean", "Sean F", ["cybersecurity", "ctf competitions", "linux", "networking"], "Plays CTF competitions on weekends. Runs Linux on everything, including his fridge."),
  person("demo_p_ana", "Ana G", ["mobile apps", "ios development", "swift", "flutter"], "Builds mobile apps in Swift and Flutter. Has three apps in the App Store, one with real users."),
  person("demo_p_ivy", "Ivy L", ["sustainability", "climate action", "environmental science", "gardening", "thrifting"], "Environmental science major. Runs the campus climate club and a community garden plot."),
  person("demo_p_theo", "Theo G", ["music production", "beats", "ableton", "dj", "house music"], "Music producer and DJ. Makes beats in Ableton, plays house music sets on Fridays."),

  // Maya L's creative crowd.
  person("demo_p_aisha", "Aisha B", ["content creation", "short-form video", "tiktok", "youtube", "video editing"], "Content creator making short-form video for TikTok, Instagram Reels and YouTube Shorts. Edits in CapCut and Premiere."),
  person("demo_p_leo", "Leo M", ["photography", "portrait photography", "street photography", "film photography"], "Photographer. Portraits, street photography and the occasional photoshoot for friends."),
  person("demo_p_zara", "Zara K", ["fashion", "thrifting", "styling", "vintage", "sewing"], "Fashion and styling. Thrifts vintage, sews her own pieces, runs a small resale shop."),
  person("demo_p_ben", "Ben C", ["filmmaking", "short films", "screenwriting", "cinematography"], "Filmmaker. Writes and shoots short films, always needs actors and a sound person."),
  person("demo_p_nadia", "Nadia F", ["illustration", "graphic design", "digital art", "posters"], "Illustrator and graphic designer. Draws gig posters and zines in Procreate."),
  person("demo_p_isla", "Isla W", ["podcasting", "writing", "journalism", "newsletters"], "Writes for the student paper and hosts a podcast interviewing interesting students."),
  person("demo_p_lucia", "Lucia V", ["cooking", "baking", "food photography", "recipes", "brunch"], "Home cook and baker. Hosts potluck dinners and photographs every brunch."),
  person("demo_p_noor", "Noor A", ["book club", "reading", "fantasy novels", "creative writing", "poetry"], "Runs a monthly book club. Reads fantasy novels and writes poetry and short stories."),
  person("demo_p_ryan", "Ryan K", ["guitar", "band", "indie rock", "concerts", "songwriting"], "Guitarist in an indie rock band that needs a drummer. Writes songs, goes to every concert."),

  // Daniel O's sports crowd.
  person("demo_p_marcus", "Marcus J", ["running", "marathon training", "run club", "half marathon"], "Runner training for his first marathon. Long runs on Sundays, always up for a running buddy."),
  person("demo_p_chloe", "Chloe D", ["climbing", "bouldering", "rock climbing", "hiking"], "Bouldering at the climbing gym four nights a week. Rock climbing trips outdoors in summer."),
  person("demo_p_dev", "Dev P", ["basketball", "pickup basketball", "raptors", "intramurals"], "Pickup basketball every Tuesday and Thursday. Raptors fan through the hard years."),
  person("demo_p_lina", "Lina H", ["yoga", "pilates", "wellness", "meditation"], "Teaches a free yoga class on the quad. Pilates on weekends."),
  person("demo_p_jordan", "Jordan T", ["gym", "powerlifting", "weightlifting", "nutrition", "meal prep"], "Powerlifting and gym every morning. Will spot you and talk meal prep."),
  person("demo_p_mateo", "Mateo S", ["soccer", "pickup soccer", "football", "champions league"], "Plays pickup soccer on Sundays. Watches every Champions League match."),
  person("demo_p_grace", "Grace N", ["tennis", "badminton", "volleyball", "swimming"], "Plays tennis and badminton, beach volleyball in summer. Swims laps before class."),
  person("demo_p_kenji", "Kenji A", ["cycling", "road biking", "bike repair", "hiking"], "Cyclist. Long road bike rides on weekends, fixes everyone's bikes for free."),
  person("demo_p_omari", "Omari B", ["volunteering", "community organizing", "mentoring", "food bank"], "Volunteers at the food bank and mentors high schoolers. Organizes community clean-ups."),
  person("demo_p_jake", "Jake H", ["skateboarding", "snowboarding", "surfing", "camping", "outdoors"], "Skateboarding in summer, snowboarding in winter. Plans camping trips for anyone who wants in."),
  person("demo_p_karim", "Karim H", ["dance", "hip hop dance", "k-pop dance", "choreography"], "Dance crew member. Hip hop and k-pop dance covers, choreography sessions on Wednesdays."),

  // Sofia R's startup crowd.
  person("demo_p_ethan", "Ethan W", ["startups", "founder", "cofounder", "saas", "pitch competitions"], "Startup founder building a SaaS tool for clubs. Looking for a cofounder who loves product."),
  person("demo_p_rina", "Rina T", ["ai", "machine learning", "llms", "research", "python"], "AI and machine learning research assistant. Builds LLM side projects in Python."),
  person("demo_p_samir", "Samir Q", ["product management", "ux design", "ui design", "user research"], "Aspiring product manager. Does UX and user research interviews for student startups."),
  person("demo_p_olivia", "Olivia M", ["fintech", "finance", "investing club", "consulting"], "Fintech and finance nerd. Runs the investing club, interning in consulting this summer."),
  person("demo_p_tom", "Tom V", ["ui design", "figma", "design systems", "branding"], "UI designer. Figma, design systems and branding for small startups."),
  person("demo_p_amara", "Amara E", ["marketing", "social media marketing", "growth", "brand partnerships"], "Marketing lead for two student startups. Social media marketing and growth experiments."),
  person("demo_p_felix", "Felix Z", ["robotics", "hardware", "3d printing", "arduino", "drones"], "Robotics team lead. 3D printing, Arduino builds and drones in the basement lab."),
  person("demo_p_hana", "Hana K", ["data science", "data analysis", "sql", "sports analytics"], "Data science student. SQL, data analysis and sports analytics dashboards for fun."),
  person("demo_p_elena", "Elena P", ["language exchange", "spanish", "french", "travel", "studying abroad"], "Runs a language exchange meetup: Spanish, French, English. Studied abroad in Madrid."),
  person("demo_p_bea", "Bea S", ["pre-med", "biology research", "study group", "mcat"], "Pre-med biology student. Runs an MCAT study group in the library."),
];

const friendship = (a: string, b: string): Friendship => {
  const [userA, userB] = a < b ? [a, b] : [b, a];
  return { id: `f_${userA}_${userB}`, userA, userB, status: "accepted", requestedBy: a, acceptedAt: FIXTURE_NOW };
};

const circle = (hub: string, ids: string[]) => ids.map((id) => friendship(hub, `demo_p_${id}`));

const MORE_FRIENDSHIPS: Friendship[] = [
  friendship("demo_sender", "demo_friend_c"),
  friendship("demo_sender", "demo_friend_d"),
  friendship("demo_sender", "demo_friend_e"),
  ...circle("demo_friend_a", ["yuki", "alex", "ravi", "ola", "sasha"]),
  // James's invented crowd also knows Jay, so it stays reachable while James is off the sender's map.
  ...circle("demo_friend_b", ["mei", "sean", "ana", "ivy", "theo", "yuki", "alex", "ravi", "ola", "sasha"]),
  ...circle("demo_friend_c", ["aisha", "leo", "zara", "ben", "nadia", "theo", "isla", "lucia", "noor", "ryan", "chloe"]),
  ...circle("demo_friend_d", ["marcus", "chloe", "dev", "lina", "jordan", "mateo", "grace", "kenji", "omari", "jake", "karim"]),
  ...circle("demo_friend_e", ["ethan", "rina", "samir", "olivia", "tom", "amara", "felix", "hana", "elena", "bea"]),
  // Real: Sunny and Angela both work on Oro; Jay and Ricky both work at Stan.
  friendship("demo_friend_c", "demo_real_angela"),
  friendship("demo_friend_b", "demo_real_ricky"),
  // A few friendships among them, so the network isn't a set of stars.
  friendship("demo_p_aisha", "demo_p_amara"),
  friendship("demo_p_ben", "demo_p_ola"),
  friendship("demo_p_rina", "demo_p_mei"),
];

const ig = (externalId: string, username: string, publicBio: string, interestTags: string[]): ExternalProfile => ({
  id: `xp_${externalId}`,
  platform: "instagram",
  externalId,
  username,
  publicBio,
  interestTags,
  fetchedAt: FIXTURE_NOW,
});

/** Public Instagram accounts (fixtures) of the sender's friends and people they mutually follow. */
const MORE_EXTERNAL_PROFILES: ExternalProfile[] = [
  // The friends' own accounts: real handles and public bios (fetched 2026-12-05).
  ig("ig_demo_friend_c", "imsunnywu", "tech | fashion | student life. @askoro.now @thepinkstairs.official", ["tech", "fashion"]),
  ig("ig_demo_friend_d", "bigmanvu", "strangers are just friends you never met before", []),
  ig("ig_demo_friend_e", "fion3r", "toronto tomfoolery", []),
  ig("ig_x_rowan", "react.rowan", "Web developer, open source maintainer, hackathon regular.", ["web development", "open source"]),
  ig("ig_x_dana", "dana.edits", "Short-form video editor. Reels, TikToks and YouTube Shorts for small brands. Content creator on the side.", ["short-form video", "content creation"]),
  ig("ig_x_oli", "35mm.oli", "Film photography around the city. Portraits, street photography, darkroom nights.", ["photography"]),
  ig("ig_x_tess", "threads.by.tess", "Thrifted fashion and styling. Vintage markets every Sunday.", ["fashion", "thrifting"]),
  ig("ig_x_kofi", "kofi.makes.beats", "Music producer. Beats in Ableton, open to collabs with singers and rappers.", ["music production"]),
  ig("ig_x_erin", "erin.runs.far", "Marathon runner. Easy runs, long runs, always looking for a running buddy.", ["running", "marathon"]),
  ig("ig_x_wes", "wall.rat.wes", "Bouldering most nights. Climbing gym regular, outdoor climbing trips in summer.", ["climbing", "bouldering"]),
  ig("ig_x_nate", "nate.buckets", "Pickup basketball at the Y. Raptors fan.", ["basketball"]),
  ig("ig_x_lu", "lu.plays.footy", "Sunday pickup soccer. Midfielder, our team needs more players.", ["soccer"]),
  ig("ig_x_arjun", "arjun.ships", "Founder building an AI startup. Looking for a technical cofounder. Pitch nights, demo days.", ["startups", "founder"]),
  ig("ig_x_june", "june.designs.ux", "Product designer. UX research, Figma, design critiques.", ["ux", "product design"]),
  ig("ig_x_mo", "ml.with.mo", "Machine learning research. LLMs, Python, reading AI papers on the subway.", ["machine learning", "ai"]),
  ig("ig_x_fatima", "fin.with.fatima", "Fintech and investing club. Personal finance explainers.", ["fintech", "finance"]),
];

const mutual = (a: string, b: string): SocialEdge => ({ sourceExternalId: a, targetExternalId: b, relationshipType: "mutual", provenance: "fixture", observedAt: FIXTURE_NOW });

const MORE_SOCIAL_EDGES: SocialEdge[] = [
  mutual("ig_demo_friend_b", "ig_x_rowan"),
  ...["ig_x_dana", "ig_x_oli", "ig_x_tess", "ig_x_kofi"].map((x) => mutual("ig_demo_friend_c", x)),
  ...["ig_x_erin", "ig_x_wes", "ig_x_nate", "ig_x_lu"].map((x) => mutual("ig_demo_friend_d", x)),
  ...["ig_x_arjun", "ig_x_june", "ig_x_mo", "ig_x_fatima"].map((x) => mutual("ig_demo_friend_e", x)),
];

/** graph.ts's invented "Ricky P" would be confused with the real Ricky Patel. */
const RENAMED: Record<string, string> = { demo_target_1: "Rory P" };

export const DEMO_PROFILES: Profile[] = [
  ...FIXTURE_PROFILES.map((p) => (REAL_OVERRIDES[p.id] ? { ...p, ...REAL_OVERRIDES[p.id] } : RENAMED[p.id] ? { ...p, displayName: RENAMED[p.id] } : p)),
  ...MORE_PROFILES,
];
/** The sender isn't friends with James Hong in the demo network, to keep the map uncrowded (Wajeeh, 2026-12-06). Tests keep graph.ts. */
const HIDDEN_FROM_SENDER = new Set(["demo_friend_a"]);
const withSender = (f: Friendship, id: string) => (f.userA === "demo_sender" && f.userB === id) || (f.userB === "demo_sender" && f.userA === id);
export const DEMO_FRIENDSHIPS: Friendship[] = [...FIXTURE_FRIENDSHIPS, ...MORE_FRIENDSHIPS].filter((f) => ![...HIDDEN_FROM_SENDER].some((id) => withSender(f, id)));
export const DEMO_BLOCKS = FIXTURE_BLOCKS;
export const DEMO_EXTERNAL_PROFILES: ExternalProfile[] = [...FIXTURE_EXTERNAL_PROFILES, ...MORE_EXTERNAL_PROFILES];
export const DEMO_SOCIAL_EDGES: SocialEdge[] = [...FIXTURE_SOCIAL_EDGES, ...MORE_SOCIAL_EDGES];
/** Goose profile → its (fixture) Instagram account. */
/**
 * The link in a real person's own public Instagram bio (fetched once with HikerAPI, 2026-12-05).
 * Research this match reads it only with GOOSE_RESEARCH_LINKS=1. Ricky, James, Lucas, Fiona and
 * Wajeeh have no link in their bio.
 */
export const DEMO_PUBLIC_LINKS: Record<string, string> = {
  barsoapang: "https://www.barsoapang.dev/",
  imsunnywu: "https://www.askoro.now/",
};

export const DEMO_IDENTITIES: Record<string, string> = {
  // Jay's real account is private, so his graph.ts Instagram account (and its mutuals) is left out.
  ...Object.fromEntries(Object.entries(FIXTURE_IDENTITIES).filter(([id]) => id !== "demo_friend_b")),
  demo_friend_c: "ig_demo_friend_c",
  demo_friend_d: "ig_demo_friend_d",
  demo_friend_e: "ig_demo_friend_e",
};
