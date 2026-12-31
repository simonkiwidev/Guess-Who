// Short questions to the server. Errors carry a word such as "locked" or "no-room".
export class ApiError extends Error {}

async function ask(path, body, method = body ? "POST" : "GET") {
  const options = { method };
  if (body instanceof FormData) options.body = body;
  else if (body) Object.assign(options, { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let response;
  try {
    response = await fetch(`/api/${path}`, options);
  } catch { throw new ApiError("offline"); }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(answer.error ?? "problem");
  return answer;
}

export const unlock = (passcode) => ask("unlock", { passcode });
export const makeRoom = async (packId, apart) => (await ask("rooms", { packId, apart })).code;
export const findRoom = (code) => ask(`rooms/${code}`);

/** Sends a recording to the room and returns its id. */
export async function sendVoice(code, token, wav) {
  let response;
  try {
    response = await fetch(`/api/rooms/${code}/voice`, { method: "POST", headers: { "X-Seat": token, "Content-Type": "audio/wav" }, body: wav });
  } catch { throw new ApiError("offline"); }
  if (!response.ok) throw new ApiError("problem");
  return (await response.json()).id;
}
export async function getVoice(code, id) {
  const response = await fetch(`/api/rooms/${code}/voice/${id}`);
  if (!response.ok) throw new ApiError("no-voice");
  return response.blob();
}

export const listPacks = async () => (await ask("packs")).packs;
export const getPack = (id) => ask(`packs/${id}`);
export const makePack = (name) => ask("packs", { name });
export const renamePack = (id, name) => ask(`packs/${id}`, { name });
export const deletePack = (id) => ask(`packs/${id}`, undefined, "DELETE");
export const removeCard = (id, cardId) => ask(`packs/${id}/cards/${cardId}`, undefined, "DELETE");

/** Adds a card, or changes one if `cardId` is given. `photo` is { big, small }, or null to keep the old one. */
export function saveCard(id, cardId, { name = "", facts = "", photo }) {
  const form = new FormData();
  form.set("name", name);
  form.set("facts", facts);
  if (photo) { form.set("big", photo.big, "big.jpg"); form.set("small", photo.small, "small.jpg"); }
  return ask(`packs/${id}/cards${cardId ? `/${cardId}` : ""}`, form);
}
