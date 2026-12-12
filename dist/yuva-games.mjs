import { allowance, api, button, field, node, panel, select, task } from "./yuva-ui.mjs";

const games = [["yuva_blitzers", "Yuva Blitzers"], ["ludo_dude", "Ludo Dude"], ["inferno", "Inferno"]];
const pieces = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟", K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "♙" };
const colours = [["blazing_red", "Blazing red"], ["lightning_cyan", "Lightning cyan"], ["indigo", "Indigo"]];

export function chessSquares(fen) {
  return fen.split(" ")[0].split("/").flatMap((rank, row) => {
    const cells = [...rank].flatMap(piece => /^[1-8]$/.test(piece) ? Array(Number(piece)).fill("") : [piece]);
    return cells.map((piece, file) => ({ square: "abcdefgh"[file] + (8 - row), piece, light: (row + file) % 2 === 0 }));
  });
}

export function movesBetween(legal, from, to) {
  return legal.filter(move => move.slice(0, 4) === from + to);
}

export function ludoPosition(progress, seat, state) {
  if (progress < 0) return { zone: "yard" };
  if (progress >= state.home_position) return { zone: "home" };
  if (progress >= state.track_length) return { zone: "lane", step: progress - state.track_length + 1 };
  return { zone: "track", square: (state.start_positions[seat] + progress) % state.track_length };
}

function renderChess(room, submit) {
  const state = room.state;
  const legal = room.status === "active" && room.seat === state.turn ? state.legal_moves : [];
  const board = node("div", { className: "yp-chess-board" });
  const promotion = node("div", { className: "yp-live-row" });
  let selected = "";
  function redraw() {
    board.replaceChildren(...chessSquares(state.fen).map(({ square, piece, light }) => {
      const candidates = selected ? movesBetween(legal, selected, square) : [];
      const cell = button(pieces[piece] ?? "", () => {
        if (candidates.length === 1) return submit("actions", { action: "move", uci: candidates[0] });
        if (candidates.length > 1) {
          promotion.replaceChildren("Promote to ", ...candidates.map(uci => button(
            ({ q: "Queen", r: "Rook", b: "Bishop", n: "Knight" })[uci[4]],
            () => submit("actions", { action: "move", uci }),
          )));
          return;
        }
        promotion.replaceChildren();
        selected = legal.some(move => move.startsWith(square)) ? square : "";
        redraw();
      }, { className: `${light ? "light" : "dark"}${selected === square ? " selected" : ""}${candidates.length ? " legal" : ""}` });
      cell.setAttribute("aria-label", `${square} ${pieces[piece] ?? "empty"}`);
      return cell;
    }));
  }
  redraw();
  return node("div", {},
    node("p", { textContent: `${state.turn === 0 ? "White" : "Black"} to move${state.in_check ? " · Check" : ""}` }),
    board, promotion,
    room.status === "active" && room.seat === state.turn
      ? button("Claim draw", () => submit("actions", { action: "claim_draw" })) : null);
}

function renderLudo(room, submit) {
  const state = room.state;
  const track = Array.from({ length: state.track_length }, () => []);
  const active = room.status === "active" && state.turn === room.seat;
  const tokens = state.tokens.map((positions, seat) => node("li", {},
    `Player ${seat + 1} `, positions.map((value, token) => {
      const position = ludoPosition(value, seat, state);
      if (position.zone === "track") track[position.square].push(`${seat + 1}.${token + 1}`);
      const label = position.zone === "track" ? `square ${position.square + 1}`
        : position.zone === "lane" ? `home lane ${position.step}` : position.zone;
      return button(`Token ${token + 1} · ${label}`, () => submit("actions", { action: "token", token }), {
        disabled: !active || seat !== room.seat || !state.legal_tokens.includes(token),
      });
    })));
  const board = node("div", { className: "yp-ludo-board" });
  const edge = state.track_length / 4;
  for (let i = 0; i < state.track_length; i += 1) {
    const side = Math.floor(i / edge);
    const step = i % edge;
    const [row, col] = [[1, 1 + step], [1 + step, edge + 1], [edge + 1, edge + 1 - step], [edge + 1 - step, 1]][side];
    const marker = track[i].join(" ");
    const cell = node("span", { className: state.safe_squares.includes(i) ? "safe" : "", textContent: marker || (state.safe_squares.includes(i) ? "★" : "·") });
    cell.style.gridArea = `${row} / ${col}`;
    cell.title = `Square ${i + 1}${marker ? " · " + marker : ""}`;
    board.append(cell);
  }
  board.append(node("strong", { textContent: "Ludo Dude" }));
  return node("div", {}, node("p", { textContent: `Player ${state.turn + 1} · Dice ${state.last_roll ?? "—"}` }),
    button("Roll dice", () => submit("actions", { action: "roll" }), { disabled: !active || state.pending_roll !== null }),
    board, node("ul", { className: "yp-live-list" }, tokens));
}

const cardText = card => [card.colour?.replaceAll("_", " "), card.number ?? card.type.replaceAll("_", " ")].filter(Boolean).join(" · ");

function renderInferno(room, submit) {
  const seat = room.players.find(player => player.id === room.your_player_id);
  const yourTurn = room.current_player_id === room.your_player_id && room.status === "active";
  const wildColour = select(colours);
  const target = select(room.players.filter(player => player.id !== room.your_player_id).map(player => [player.id, player.name]));
  const choices = new Set();
  const cards = room.your_hand.map(card => {
    const selectForChallenge = node("input", { type: "checkbox", onchange: event => {
      if (event.target.checked) choices.add(card.id); else choices.delete(card.id);
    } });
    const act = button(cardText(card), () => submit("play", {
      card_id: card.id, ...(card.colour ? {} : { chosen_colour: wildColour.value }),
    }), { disabled: !room.playable_card_ids.includes(card.id), className: "yp-inferno-card" });
    act.dataset.colour = card.colour ?? "wild";
    return node("div", {}, act, field("Select", selectForChallenge));
  });
  return node("div", {},
    node("p", { textContent: `Turn: ${room.players.find(player => player.id === room.current_player_id)?.name ?? "Waiting"}` }),
    node("p", { textContent: room.top_card ? `Top card: ${cardText(room.top_card)}` : "No card played." }),
    node("ul", { className: "yp-live-list" }, room.players.map(player => node("li", {
      textContent: `${player.name} · ${player.card_count} cards${player.connected ? "" : " · disconnected"}`,
    }))),
    field("Wild card colour", wildColour), node("div", { className: "yp-live-row" }, cards),
    node("div", { className: "yp-live-row" },
      button("Draw", () => submit("draw"), { disabled: !room.can_draw }),
      button("Pass drawn card", () => submit("pass"), { disabled: !yourTurn || !room.drawn_card_id }),
      button("Colour challenge", () => submit("colour-challenge", { card_ids: [...choices] }), { disabled: !yourTurn || !room.challenge_remaining }),
      button("Triple Hamburger", () => submit("triple-hamburger", { card_ids: [...choices] }), { disabled: !yourTurn }),
      button("Mysterio", () => submit("mysterio"), { disabled: room.status !== "active" }),
      field("Report player", target), button("Report Mysterio", () => submit("mysterio/report", { target_player_id: target.value }), { disabled: !target.value || room.status !== "active" }),
      button("Reconnect", () => submit("reconnect"), { disabled: seat?.connected !== false }),
    ));
}

export function mountGames(container, childId) {
  const view = panel("Games");
  const group = select(games);
  const roomCode = node("input", { placeholder: "Enter room code", maxLength: 128 });
  const timer = node("p", {});
  const gameBody = node("div", {});
  const connection = node("p", {});
  const history = node('ul', { className: 'yp-live-list' });
  connection.setAttribute("role", "status");
  let room;
  let game;
  let busy = false;
  let revision;
  let lastAction;
  let poll;
  let polling = false;
  let stopped = false;

  async function refreshTime() {
    try {
      const time = await api("gaming", { id: childId });
      timer.textContent = `${allowance(time.remaining_seconds)} remaining · ${allowance(time.daily_limit_seconds)} daily allowance${time.can_play ? "" : " · Daily limit reached"}`;
    } catch (error) { timer.textContent = error.message; }
  }

  function show(value, force = false) {
    room = value;
    const signature = game === "inferno"
      ? JSON.stringify([room.status, room.players, room.your_hand, room.top_card, room.current_player_id, room.challenge_remaining, room.drawn_card_id])
      : room.revision;
    if (!force && signature === revision) return;
    revision = signature;
    const owner = game === "inferno" ? room.host_id === room.your_player_id : room.seat === 0;
    const heading = node("p", { textContent: `Room ${room.room_id} · ${room.status}` });
    const winner = game === "inferno" ? room.players.find(player => player.id === room.winner_id)?.name
      : room.winner === null || room.winner === undefined ? null : room.computer_opponent && room.winner === 1 ? 'Computer' : `Player ${room.winner + 1}`;
    gameBody.replaceChildren(heading,
      room.status === "waiting" ? node("p", { textContent: room.computer_opponent || room.players?.some(player => player.is_bot) ? 'Computer opponent ready.' : 'Share the room code with the other player.' }) : null,
      room.status === "waiting" && owner ? button("Start match", () => submit("start")) : null,
      room.status === "finished" ? node("p", { textContent: winner ? `Winner: ${winner}` : `Match ended · ${room.reason ?? "No winner"}` }) : null,
      game === "inferno" ? renderInferno(room, submit) : room.state
        ? (game === "yuva_blitzers" ? renderChess : renderLudo)(room, submit) : null,
      room.status === "active" && game !== "inferno"
        ? button("Resign", () => submit("actions", { action: "resign" })) : null,
      game === "inferno" && room.status !== "finished" ? button("Leave room", () => submit("leave")) : null);
  }

  async function submit(operation, body = {}) {
    if (busy || !room) return;
    busy = true;
    const current = room;
    const request = game !== "inferno" ? { ...body, expected_revision: current.revision } : body;
    const fingerprint = JSON.stringify([game, current.room_id, operation, request]);
    if (lastAction?.fingerprint !== fingerprint) lastAction = { fingerprint, id: crypto.randomUUID() };
    await task(view.status, async () => {
      const result = await api(operation, { game, room: current.room_id, actionId: lastAction.id, body: request });
      if (stopped) return;
      lastAction = undefined;
      if (operation === "leave") { room = undefined; gameBody.replaceChildren("Left room."); clearInterval(poll); }
      else show(result, true);
      await refreshTime();
    });
    busy = false;
  }

  async function pollRoom() {
    if (!container.isConnected) { clearInterval(poll); return; }
    if (!room || busy || polling) return;
    polling = true;
    const current = room;
    const selectedGame = game;
    try {
      const result = await api("state", { game: selectedGame, room: current.room_id });
      if (room === current && game === selectedGame && !busy) {
        connection.textContent = "";
        show(result);
        if (result.status === "finished" || result.status === "cancelled") clearInterval(poll);
      }
    } catch (error) {
      if (room === current) {
        connection.textContent = error.message;
        if ([401, 403, 404].includes(error.status)) clearInterval(poll);
      }
    } finally { polling = false; }
  }

  async function open(operation, control) {
    if (busy) return;
    busy = true;
    const selectedGame = group.value;
    await task(view.status, async () => {
      const code = roomCode.value.trim();
      if (!['createRoom', 'createBotRoom'].includes(operation) && !code) throw new Error("Enter a room code.");
      const args = { game: selectedGame, room: code };
      let result;
      if (operation === "reopen") {
        result = await api("state", args);
        if (selectedGame === "inferno" && result.players.find(player => player.id === result.your_player_id)?.connected === false) {
          result = await api("reconnect", args);
        }
      } else { result = await api(operation, args); }
      if (stopped) return;
      game = selectedGame;
      connection.textContent = "";
      show(result, true);
      clearInterval(poll);
      poll = setInterval(pollRoom, 3000);
      await refreshTime();
    }, control);
    busy = false;
  }

  view.body.append(node("div", { className: "yp-live-row" }, field("Choose game", group), field("Room code", roomCode),
    button("Create room", e => open("createRoom", e.currentTarget)),
    button('Play computer', e => open('createBotRoom', e.currentTarget)),
    button("Join room", e => open("join", e.currentTarget)),
    button("Reopen room", e => open("reopen", e.currentTarget))), timer, button("Refresh allowance", refreshTime), connection, gameBody,
  button('Match history', event => task(view.status, async () => {
    const { matches } = await api('matchHistory', { id: childId });
    history.replaceChildren(...(matches.length ? matches.map(match => node('li', {
      textContent: `${match.game.replaceAll('_', ' ')} · ${match.outcome} · ${allowance(match.duration_seconds)} · ${new Date(match.finished_at).toLocaleDateString()}`,
    })) : [node('li', { textContent: 'No completed matches recorded.' })]));
  }, event.currentTarget)), history);
  container.replaceChildren(view.root);
  refreshTime();
  return {
    choose(value) { group.value = value; },
    stop() { stopped = true; clearInterval(poll); },
  };
}
