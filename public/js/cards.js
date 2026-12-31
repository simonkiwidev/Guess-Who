// Builds cards from pack data.
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export function createCard() {
  const img = el("img", { alt: "", draggable: false });
  const name = el("span", { className: "name" });
  const node = el("button", { type: "button", className: "card" },
    el("span", { className: "turner" },
      el("span", { className: "front" }, img, name),
      el("span", { className: "back" })));

  return {
    node,
    show(character) {
      if (img.getAttribute("src") !== character.thumb) img.src = character.thumb;
      name.textContent = character.name;
    },
    turn(down, label) {
      node.classList.toggle("down", down);
      node.setAttribute("aria-label", label);
    },
  };
}

export function largeCard(character) {
  const img = el("img", { alt: "", src: character.image });
  img.style.backgroundImage = `url("${character.thumb}")`; // shows while the big one loads
  return el("article", {}, img, el("h2", { textContent: character.name }),
    el("ul", {}, ...character.facts.map((fact) => el("li", { textContent: fact }))));
}
