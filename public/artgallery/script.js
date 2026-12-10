// Tantrum Art — mockup script.
// THE ARTWORK LIST: this is the one place to edit. Replace each placeholder
// with a real piece: title, medium, year, price, available true/false, and
// `image` set to a photo file (e.g. "art/piece-one.jpg") once photos exist.
// While `image` is null, a placeholder shape in the site palette is drawn.

const ARTWORK = [
  { title: "[Piece title]", medium: "[Medium]", year: "[Year]", price: "[$]", available: true,  image: null, hue: 0 },
  { title: "[Piece title]", medium: "[Medium]", year: "[Year]", price: "[$]", available: true,  image: null, hue: 1 },
  { title: "[Piece title]", medium: "[Medium]", year: "[Year]", price: "[$]", available: false, image: null, hue: 2 },
  { title: "[Piece title]", medium: "[Medium]", year: "[Year]", price: "[$]", available: true,  image: null, hue: 3 },
  { title: "[Piece title]", medium: "[Medium]", year: "[Year]", price: "[$]", available: true,  image: null, hue: 4 },
  { title: "[Piece title]", medium: "[Medium]", year: "[Year]", price: "[$]", available: true,  image: null, hue: 5 },
  { title: "[Piece title]", medium: "[Medium]", year: "[Year]", price: "[$]", available: false, image: null, hue: 6 },
  { title: "[Piece title]", medium: "[Medium]", year: "[Year]", price: "[$]", available: true,  image: null, hue: 7 },
  { title: "[Piece title]", medium: "[Medium]", year: "[Year]", price: "[$]", available: true,  image: null, hue: 8 },
];

// Placeholder shapes in the spec palette, varied heights for the masonry grid.
const PALETTE = ["var(--color-terracotta)", "var(--color-ochre)", "var(--color-sienna)", "var(--color-charcoal)"];
function placeholderSVG(i) {
  const h = [520, 640, 440, 580, 480, 660, 500, 600, 460][i % 9];
  const a = PALETTE[i % 4], b = PALETTE[(i + 1) % 4], c = PALETTE[(i + 2) % 4];
  const shapes = [
    `<circle cx="200" cy="${h * 0.38}" r="120" fill="${a}"/><path d="M0 ${h} L200 ${h * 0.55} L400 ${h} Z" fill="${b}"/>`,
    `<rect x="60" y="60" width="130" height="${h - 120}" fill="${a}"/><circle cx="290" cy="${h * 0.4}" r="80" fill="${b}"/>`,
    `<path d="M0 ${h * 0.7} Q 200 ${h * 0.3} 400 ${h * 0.65} V${h} H0 Z" fill="${a}"/><circle cx="110" cy="${h * 0.3}" r="55" fill="${c}"/>`,
  ][i % 3];
  return `<svg viewBox="0 0 400 ${h}" role="img" aria-label="Placeholder artwork ${i + 1} — photo goes here">
    <rect width="400" height="${h}" fill="var(--color-paper)"/>${shapes}</svg>`;
}

const grid = document.getElementById("gallery-grid");
grid.innerHTML = ARTWORK.map((piece, i) => `
  <figure class="gallery-item">
    <div class="frame">
      ${piece.image
        ? `<img src="${piece.image}" alt="${piece.title}" loading="lazy">`
        : placeholderSVG(i) + `<span class="placeholder-tag">Placeholder</span>`}
    </div>
    <figcaption>
      <div class="row">
        <span class="title">${piece.title}</span>
        <span class="badge ${piece.available ? "badge-available" : "badge-sold"}">
          ${piece.available ? "Available" : "Sold"}</span>
      </div>
      <div class="row meta"><span>${piece.medium} · ${piece.year}</span><span>${piece.price}</span></div>
    </figcaption>
  </figure>`).join("");

// Light / dark style toggle (Option A / Option B).
const toggle = document.getElementById("theme-toggle");
function syncToggle() {
  toggle.textContent = document.documentElement.dataset.theme === "dark" ? "Light" : "Dark";
}
toggle.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  history.replaceState(null, "", next === "dark" ? "#dark" : location.pathname);
  syncToggle();
});
syncToggle();

// Commission form is a mockup — no backend yet.
document.getElementById("commission-form").addEventListener("submit", (e) => {
  e.preventDefault();
  document.getElementById("form-note").textContent =
    "Thanks — in the live site this sends straight to the collective's email.";
});

document.getElementById("year").textContent = new Date().getFullYear();
