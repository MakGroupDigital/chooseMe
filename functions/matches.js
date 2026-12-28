/**
 * Matchs et pronostics — traitement 100 % serveur (Choose-Me, 15/11/2026).
 *
 * - syncMatches : récupère les matchs sur TheSportsDB toutes les 10 minutes
 *   (même logique que l'appli : grandes ligues + matchs du jour, -2 / +14 jours).
 * - processMatchResults : quand un match passe à « finished », règle les pronostics
 *   en attente et crédite 100 points par pronostic gagné, une seule fois (transaction).
 * - settlePendingPredictions : filet de sécurité planifié qui règle les pronostics
 *   restés en attente sur des matchs terminés.
 *
 * Les téléphones ne peuvent plus écrire dans matches / wallets / transactions
 * (voir firestore.rules) : seul ce code serveur (Admin SDK) le fait.
 */
const functions = require("firebase-functions");
const admin = require("firebase-admin");

const POINTS_PER_WIN = 100;
// Clé TheSportsDB : "123" = clé de test gratuite (limitée). Pour une clé premium : variable THESPORTSDB_KEY.
const BASE_URL = `https://www.thesportsdb.com/api/v1/json/${process.env.THESPORTSDB_KEY || "123"}`;
const LEAGUES = [
  { name: "FIFA World Cup", id: "4429" },
  { name: "UEFA Champions League", id: "4480" },
  { name: "UEFA Europa League", id: "4481" },
  { name: "Copa Libertadores", id: "4501" },
  { name: "English Premier League", id: "4328" },
  { name: "Spanish La Liga", id: "4335" },
  { name: "German Bundesliga", id: "4331" },
  { name: "Italian Serie A", id: "4332" },
  { name: "French Ligue 1", id: "4334" },
  { name: "Scottish Premier League", id: "4330" },
];
const DAY_LOOKBACK = 2;
const DAY_LOOKAHEAD = 14;

const db = () => admin.firestore();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  }
}

/** Même parsing que services/liveMatchService.ts (parseTheSportsDbEvent). */
function parseEvent(event, leagueName) {
  let startTime = new Date();
  if (event.strTimestamp) {
    const d = new Date(event.strTimestamp);
    if (!Number.isNaN(d.getTime())) startTime = d;
  } else if (event.dateEvent) {
    startTime = new Date(event.dateEvent);
    if (event.strTime) {
      const [h, m] = String(event.strTime).split(":").map((v) => parseInt(v, 10));
      if (!Number.isNaN(h) && !Number.isNaN(m)) startTime.setUTCHours(h, m, 0, 0);
    }
  }

  const statusStr = String(event.strStatus || "").toLowerCase();
  const hasScore = event.intHomeScore !== null && event.intHomeScore !== undefined &&
    event.intAwayScore !== null && event.intAwayScore !== undefined;
  let status = "scheduled";
  if (["ft", "finished", "after penalties", "aet"].some((s) => statusStr.includes(s))) {
    status = "finished";
  } else if (["live", "1h", "2h", "ht", "in play"].some((s) => statusStr.includes(s))) {
    status = "live";
  } else if (statusStr.includes("postponed") || statusStr.includes("cancelled") ||
    String(event.strPostponed || "").toLowerCase() === "yes") {
    status = "postponed";
  } else if (hasScore) {
    status = startTime.getTime() < Date.now() ? "finished" : "scheduled";
  }

  return {
    externalId: String(event.idEvent || ""),
    teamAName: event.strHomeTeam || "",
    teamALogo: event.strHomeTeamBadge || "",
    teamBName: event.strAwayTeam || "",
    teamBLogo: event.strAwayTeamBadge || "",
    competition: event.strLeague || leagueName || "Football",
    startTime,
    status,
    scoreA: parseInt(String(event.intHomeScore ?? "0"), 10) || 0,
    scoreB: parseInt(String(event.intAwayScore ?? "0"), 10) || 0,
    predictionsEnabled: status === "scheduled" && startTime.getTime() > Date.now(),
  };
}

async function fetchAllMatches() {
  const urls = [];
  for (const league of LEAGUES) {
    urls.push([`${BASE_URL}/eventsnextleague.php?id=${league.id}`, league.name]);
    urls.push([`${BASE_URL}/eventspastleague.php?id=${league.id}`, league.name]);
  }
  for (let offset = -DAY_LOOKBACK; offset <= DAY_LOOKAHEAD; offset++) {
    const d = new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    urls.push([`${BASE_URL}/eventsday.php?d=${d}&s=Soccer`, ""]);
  }

  const byId = new Map();
  for (let i = 0; i < urls.length; i += 6) {
    const batch = urls.slice(i, i + 6);
    const results = await Promise.all(batch.map(([u]) => fetchJson(u)));
    results.forEach((data, j) => {
      for (const ev of (data && Array.isArray(data.events) ? data.events : [])) {
        const m = parseEvent(ev, batch[j][1]);
        if (m.externalId && m.teamAName && m.teamBName) byId.set(m.externalId, m);
      }
    });
    await sleep(150);
  }
  return [...byId.values()];
}

/** Retrouve le document d'un match, quel que soit l'ancien format (externalId, external_id ou id = idEvent). */
async function findMatchRef(externalId) {
  const col = db().collection("matches");
  const byField = await col.where("externalId", "==", externalId).limit(1).get();
  if (!byField.empty) return byField.docs[0].ref;
  const byLegacyField = await col.where("external_id", "==", externalId).limit(1).get();
  if (!byLegacyField.empty) return byLegacyField.docs[0].ref;
  const byId = await col.doc(externalId).get();
  if (byId.exists) return byId.ref;
  return null;
}

async function upsertMatch(m) {
  const data = {
    externalId: m.externalId,
    team_a_name: m.teamAName,
    team_a_logo: m.teamALogo,
    team_b_name: m.teamBName,
    team_b_logo: m.teamBLogo,
    competition: m.competition,
    start_time: admin.firestore.Timestamp.fromDate(m.startTime),
    status: m.status,
    score_a: m.scoreA,
    score_b: m.scoreB,
    match_minute: 0,
    predictions_enabled: m.predictionsEnabled,
    reward_amount: POINTS_PER_WIN,
    updated_at: admin.firestore.FieldValue.serverTimestamp(),
  };
  const ref = await findMatchRef(m.externalId);
  if (!ref) {
    await db().collection("matches").doc(m.externalId).set({
      ...data,
      created_at: admin.firestore.FieldValue.serverTimestamp(),
    });
    return "created";
  }
  const current = (await ref.get()).data() || {};
  // Un match terminé ne revient jamais en arrière (évite de re-régler des pronostics).
  if (current.status === "finished" && m.status !== "finished") return "skipped";
  const changed = ["status", "score_a", "score_b", "predictions_enabled", "team_a_logo", "team_b_logo"]
    .some((k) => current[k] !== data[k]) ||
    current.start_time?.toMillis?.() !== data.start_time.toMillis();
  if (!changed) return "unchanged";
  await ref.update(data);
  return "updated";
}

/** Règle un pronostic et crédite le wallet en une seule transaction (idempotent). */
async function settlePrediction(predictionRef, result, matchId, matchLabel) {
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(predictionRef);
    const p = snap.data();
    if (!p || p.status !== "pending") return "already";

    const won = p.prediction === result;
    const userId = p.user_id || p.user_ref?.id;
    let walletRef = null;
    let walletExists = false;

    if (won && userId) {
      const userRef = db().doc(`users/${userId}`);
      const wallets = await tx.get(db().collection("wallets").where("user_ref", "==", userRef).limit(1));
      walletExists = !wallets.empty;
      walletRef = walletExists ? wallets.docs[0].ref : db().collection("wallets").doc();
    }

    tx.update(predictionRef, {
      status: won ? "won" : "lost",
      points_awarded: won ? POINTS_PER_WIN : 0,
      processed_at: admin.firestore.FieldValue.serverTimestamp(),
    });

    if (won && userId) {
      const userRef = db().doc(`users/${userId}`);
      if (walletExists) {
        tx.update(walletRef, {
          points: admin.firestore.FieldValue.increment(POINTS_PER_WIN),
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
        });
      } else {
        tx.set(walletRef, {
          user_ref: userRef,
          points: POINTS_PER_WIN,
          created_at: admin.firestore.FieldValue.serverTimestamp(),
          updated_at: admin.firestore.FieldValue.serverTimestamp(),
        });
      }
      tx.set(db().collection("transactions").doc(`win_${predictionRef.id}`), {
        wallet_ref: walletRef,
        user_ref: userRef,
        match_ref: db().doc(`matches/${matchId}`),
        type: "credit",
        amount: POINTS_PER_WIN,
        reward_type: "prediction_win",
        description: `Pronostic gagnant : ${matchLabel} (+${POINTS_PER_WIN} points)`,
        created_at: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
    return won ? "won" : "lost";
  });
}

async function settleMatch(matchId, match) {
  const result = match.score_a > match.score_b ? "team_a" : match.score_b > match.score_a ? "team_b" : "draw";
  const col = db().collection("pronostics");
  const [byId, byRef] = await Promise.all([
    col.where("match_id", "==", matchId).get(),
    col.where("match_ref", "==", db().doc(`matches/${matchId}`)).get(),
  ]);
  const refs = new Map();
  [...byId.docs, ...byRef.docs].forEach((d) => {
    if (d.data().status === "pending") refs.set(d.id, d.ref);
  });

  const label = `${match.team_a_name || "?"} vs ${match.team_b_name || "?"}`;
  const counts = { won: 0, lost: 0, already: 0 };
  for (const ref of refs.values()) {
    try {
      counts[await settlePrediction(ref, result, matchId, label)] += 1;
    } catch (e) {
      console.error(`Erreur pronostic ${ref.id}:`, e);
    }
  }
  console.log(`🏁 ${label} (${match.score_a}-${match.score_b}) : ${counts.won} gagnant(s), ${counts.lost} perdant(s)`);
  return counts;
}

exports.syncMatches = functions
  .region("us-central1")
  .runWith({ timeoutSeconds: 300, memory: "512MB" })
  .pubsub.schedule("every 10 minutes")
  .onRun(async () => {
    const sportsStartedAt = Date.now();
    const matches = await fetchAllMatches();
    const stats = { created: 0, updated: 0, unchanged: 0, skipped: 0 };
    for (const m of matches) {
      try {
        stats[await upsertMatch(m)] += 1;
      } catch (e) {
        console.error(`Erreur match ${m.externalId}:`, e);
      }
    }
    console.log(`🔄 Matchs : ${matches.length} reçus`, stats);
    // Isolated optional sports cache; legacy collection/settlement stays unchanged.
    if (process.env.CHOOSEME_PUBLIC_FIXTURES_ENABLED === "1") {
      try {
        const { optionalPublicFixturesAfterHistory } = require("./publicFixturesExistingSchedule");
        const sport = await optionalPublicFixturesAfterHistory({db:db(),startedAt:sportsStartedAt});
        console.log("Public fixture cache", sport);
      } catch (_) {
        console.warn("Public fixture cache unavailable");
      }
    }
    return null;
  });

exports.processMatchResults = functions
  .region("us-central1")
  .firestore.document("matches/{matchId}")
  .onUpdate(async (change, context) => {
    const before = change.before.data() || {};
    const after = change.after.data();
    if (!after || after.status !== "finished" || before.status === "finished") return null;
    await settleMatch(context.params.matchId, after);
    return null;
  });

/** Filet de sécurité : règle les pronostics encore « pending » sur des matchs déjà terminés. */
exports.settlePendingPredictions = functions
  .region("us-central1")
  .runWith({ timeoutSeconds: 300 })
  .pubsub.schedule("every 60 minutes")
  .onRun(async () => {
    const pending = await db().collection("pronostics").where("status", "==", "pending").limit(500).get();
    const matchIds = new Set();
    pending.docs.forEach((d) => {
      const p = d.data();
      const id = p.match_id || p.match_ref?.id;
      if (id) matchIds.add(id);
    });
    for (const id of matchIds) {
      const snap = await db().doc(`matches/${id}`).get();
      if (snap.exists && snap.data().status === "finished") await settleMatch(id, snap.data());
    }
    return null;
  });
