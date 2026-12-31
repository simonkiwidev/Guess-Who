// Short questions to the server. Errors carry a word such as "locked" or "no-room".
export class ApiError extends Error {}

async function ask(path, body) {
  let response;
  try {
    response = await fetch(`/api/${path}`, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch { throw new ApiError("offline"); }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(answer.error ?? "problem");
  return answer;
}

export const unlock = (passcode) => ask("unlock", { passcode });
export const makeRoom = async (packId) => (await ask("rooms", { packId })).code;
export const findRoom = (code) => ask(`rooms/${code}`);
