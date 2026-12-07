// Edição de texto do teclado virtual (teclado.tsx), sem DOM: o que cada tecla faz com o valor e o cursor de um
// campo, respeitando o tamanho máximo e, nos campos numéricos, o formato e a faixa (min/max).

/** Valor do campo e a seleção (início = fim: só o cursor). */
export type Edicao = { valor: string; inicio: number; fim: number };

export type Limites = {
  /** Tamanho máximo (`maxLength`); ausente ou negativo: sem limite. */
  maxLength?: number;
  /** Campo numérico (`type="number"`): só número, com vírgula ou ponto e sinal. */
  numero?: boolean;
  min?: number;
  max?: number;
};

const FORMATO_NUMERO = /^-?\d*([.,]\d*)?$/;

/**
 * O texto pode ficar num campo numérico enquanto se digita? Aceita os passos do meio ("", "-", "12,"). Recusa o que
 * passa do máximo (quando o máximo não é negativo: digitar mais algarismos só aumenta o número) e do mínimo (quando
 * o mínimo não é positivo, pelo mesmo motivo); abaixo de um mínimo positivo pode, porque o número ainda vai crescer.
 */
export function numeroAceito(texto: string, lim: Limites): boolean {
  if (!FORMATO_NUMERO.test(texto)) return false;
  const negativo = texto.startsWith('-');
  if (negativo && lim.min !== undefined && lim.min >= 0) return false;
  const n = Number(texto.replace(',', '.'));
  if (!/\d/.test(texto) || Number.isNaN(n)) return true; // "", "-", ",": ainda digitando
  if (lim.max !== undefined && lim.max >= 0 && n > lim.max) return false;
  if (lim.min !== undefined && lim.min <= 0 && n < lim.min) return false;
  return true;
}

function cabe(novo: string, antes: string, lim: Limites): boolean {
  // um valor que já passa do limite (vindo de fora) pode diminuir, mas não crescer
  if (lim.maxLength !== undefined && lim.maxLength >= 0 && novo.length > lim.maxLength && novo.length > antes.length) return false;
  if (lim.numero && !numeroAceito(novo, lim)) return false;
  return true;
}

/** Digita `texto` no lugar da seleção. `null`: a tecla não cabe (tamanho ou formato) e nada muda. */
export function inserir(e: Edicao, texto: string, lim: Limites = {}): Edicao | null {
  const novo = e.valor.slice(0, e.inicio) + texto + e.valor.slice(e.fim);
  if (!cabe(novo, e.valor, lim)) return null;
  const cursor = e.inicio + texto.length;
  return { valor: novo, inicio: cursor, fim: cursor };
}

/** Apaga a seleção ou o caractere antes do cursor (um emoji ou outro par substituto sai inteiro). */
export function apagar(e: Edicao, lim: Limites = {}): Edicao | null {
  let inicio = e.inicio;
  if (e.inicio === e.fim) {
    if (e.inicio === 0) return null;
    inicio = e.inicio - 1;
    const c = e.valor.charCodeAt(inicio);
    if (inicio > 0 && c >= 0xdc00 && c <= 0xdfff) inicio -= 1;
  }
  const novo = e.valor.slice(0, inicio) + e.valor.slice(e.fim);
  // num campo numérico, apagar pode deixar um passo do meio inválido ("-,5" → "-5" é válido; "1-" não acontece)
  if (lim.numero && !numeroAceito(novo, { ...lim, max: undefined, min: undefined }) && novo !== '') return null;
  return { valor: novo, inicio, fim: inicio };
}

/** Troca o sinal de um número (põe ou tira o "-" do começo), mantendo o cursor no mesmo algarismo. */
export function trocarSinal(e: Edicao, lim: Limites = {}): Edicao | null {
  if (e.valor.startsWith('-')) {
    const novo = e.valor.slice(1);
    if (!cabe(novo, e.valor, lim)) return null;
    return { valor: novo, inicio: Math.max(0, e.inicio - 1), fim: Math.max(0, e.fim - 1) };
  }
  const novo = `-${e.valor}`;
  if (!cabe(novo, e.valor, lim)) return null;
  return { valor: novo, inicio: e.inicio + 1, fim: e.fim + 1 };
}

/**
 * O valor de um campo numérico como o `type="number"` aceita: vírgula vira ponto e o que ficou pela metade
 * ("12,", "-") é completado ou apagado. Usado ao devolver o campo ao tipo número quando o teclado fecha.
 */
export function normalizarNumero(texto: string): string {
  let v = texto.trim().replace(',', '.');
  if (v.endsWith('.')) v = v.slice(0, -1);
  if (v.startsWith('.')) v = `0${v}`;
  if (v.startsWith('-.')) v = `-0${v.slice(1)}`;
  if (v === '-' || v === '') return '';
  return Number.isNaN(Number(v)) ? '' : v;
}
