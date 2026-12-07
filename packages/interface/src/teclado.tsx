// Teclado virtual na própria tela, para o monitor de toque da bancada (sem teclado físico). Aparece ao tocar num
// campo de texto, número ou busca, em qualquer tela e diálogo; cada sistema monta um <TecladoVirtual /> só, dentro
// do ProvedorIdioma. A edição (cursor, maxLength, faixa dos números) fica em teclado-edicao.ts.
//
// Quando liga: por padrão, em aparelho com toque que não seja Android/iOS (lá o teclado do próprio aparelho já
// funciona). A escolha do botão de ligar/desligar fica no navegador (localStorage `tecladoVirtual`). Com o teclado
// ligado, o campo em foco ganha inputmode="none", para o Windows não abrir o teclado dele por cima.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as EventoPonteiro, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useIdioma } from './idioma.ts';
import { apagar, inserir, normalizarNumero, trocarSinal, type Edicao, type Limites } from './teclado-edicao.ts';
import './teclado.css';

const CHAVE = 'tecladoVirtual';
// tipos de <input> em que se digita (os outros, como data, cor e caixa de marcar, têm o seu próprio controle)
const TIPOS_DIGITAVEIS = new Set(['text', 'search', 'email', 'url', 'tel', 'password', 'number']);

type Campo = HTMLInputElement | HTMLTextAreaElement;
type Camada = 'letras' | 'simbolos' | 'acentos';

/** Campo onde se digita, habilitado e editável. */
function digitavel(el: EventTarget | null): el is Campo {
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) return TIPOS_DIGITAVEIS.has(el.type) && !el.readOnly && !el.disabled;
  return false;
}

/** Android, iPhone ou iPad (o iPadOS se apresenta como Mac, mas com toque). */
export function aparelhoMovel(): boolean {
  const ua = navigator.userAgent;
  return /Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function temToque(): boolean {
  return navigator.maxTouchPoints > 0 || (typeof matchMedia === 'function' && (matchMedia('(pointer: coarse)').matches || matchMedia('(any-pointer: coarse)').matches));
}

/** O teclado virtual está ligado? A escolha salva vale; sem ela, o padrão do aparelho. */
export function tecladoLigado(): boolean {
  try {
    const salvo = localStorage.getItem(CHAVE);
    if (salvo === 'ligado') return true;
    if (salvo === 'desligado') return false;
  } catch {
    // sem armazenamento: segue o padrão
  }
  return temToque() && !aparelhoMovel();
}

/** Muda o valor como o teclado físico: pelo setter nativo e com o evento 'input', para o onChange do React rodar. */
function definirValor(el: Campo, valor: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, valor);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function selecao(el: Campo): Edicao {
  const valor = el.value;
  try {
    const inicio = el.selectionStart;
    const fim = el.selectionEnd;
    if (inicio !== null && fim !== null) return { valor, inicio, fim };
  } catch {
    // tipos sem seleção (email): digita no fim
  }
  return { valor, inicio: valor.length, fim: valor.length };
}

function posicionarCursor(el: Campo, cursor: number): void {
  try {
    el.setSelectionRange(cursor, cursor);
  } catch {
    // tipos sem seleção
  }
}

const numeroDoAtributo = (v: string | null): number | undefined => (v === null || v.trim() === '' || Number.isNaN(Number(v)) ? undefined : Number(v));

const ehNumero = (el: Campo): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === 'number';
/** O inputmode que o campo tinha antes de o teclado pôr "none". */
const modoOriginal = (el: Campo) => (el.dataset.tecladoPreparado ? el.dataset.tecladoModo ?? '' : el.getAttribute('inputmode') ?? '');

function limitesDe(el: Campo): Limites {
  return {
    maxLength: el.maxLength,
    numero: ehNumero(el),
    min: numeroDoAtributo(el.getAttribute('min')),
    max: numeroDoAtributo(el.getAttribute('max')),
  };
}

/** Mesmo número (ou os dois vazios), escrito com vírgula ou ponto. */
function mesmoNumero(a: string, b: string): boolean {
  const x = normalizarNumero(a);
  const y = normalizarNumero(b);
  return x === y || (x !== '' && y !== '' && Number(x) === Number(y));
}

/** Prepara o campo para o teclado virtual: inputmode="none", para o Windows não abrir o teclado dele. */
function preparar(el: Campo): void {
  if (el.dataset.tecladoPreparado) return;
  el.dataset.tecladoPreparado = '1';
  el.dataset.tecladoModo = el.getAttribute('inputmode') ?? '';
  el.setAttribute('inputmode', 'none');
}

/** Devolve o campo como era (ao sair dele, ao desligar o teclado ou se o foco não chegou nele). */
function restaurar(el: Campo): void {
  if (!el.dataset.tecladoPreparado) return;
  const modo = el.dataset.tecladoModo;
  if (modo) el.setAttribute('inputmode', modo);
  else el.removeAttribute('inputmode');
  delete el.dataset.tecladoPreparado;
  delete el.dataset.tecladoModo;
}

/** Enter como no teclado físico: keydown no campo e, se ninguém cancelar, o envio do formulário (o botão padrão). */
function enter(el: HTMLInputElement): void {
  const opcoes = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
  const seguir = el.dispatchEvent(new KeyboardEvent('keydown', opcoes));
  el.dispatchEvent(new KeyboardEvent('keyup', opcoes));
  const form = el.form;
  if (!seguir || !form) return;
  const padrao = Array.from(form.elements).find(
    (b): b is HTMLButtonElement | HTMLInputElement =>
      (b instanceof HTMLButtonElement && b.type === 'submit') || (b instanceof HTMLInputElement && (b.type === 'submit' || b.type === 'image')),
  );
  if (padrao) {
    if (!padrao.disabled) padrao.click();
  } else {
    form.requestSubmit();
  }
}

// ---------------- teclas ----------------

type Tecla =
  | { tipo: 'texto'; texto: string; largura?: number; rotulo?: string }
  | { tipo: 'apagar' | 'shift' | 'enter' | 'espaco' | 'sinal' | 'fechar' | 'desligar'; largura?: number }
  | { tipo: 'camada'; camada: Camada; rotulo: string; largura?: number }
  | { tipo: 'vazio'; largura?: number };

const tx = (s: string): Tecla[] => Array.from(s).map((c) => ({ tipo: 'texto', texto: c }));
const NUMEROS = tx('1234567890');

const LETRAS: Tecla[][] = [
  NUMEROS,
  tx('qwertyuiop'),
  tx('asdfghjklç'),
  [{ tipo: 'shift', largura: 1.5 }, ...tx('zxcvbnm,.'), { tipo: 'apagar', largura: 1.5 }],
];
const ACENTOS: Tecla[][] = [
  NUMEROS,
  tx('áàâãéêíóôõ'),
  tx('úüçñèìòùªº'),
  [{ tipo: 'shift', largura: 1.5 }, ...tx("'\"-_/@:;?"), { tipo: 'apagar', largura: 1.5 }],
];
const SIMBOLOS: Tecla[][] = [
  NUMEROS,
  tx('!@#$%&*()_'),
  tx('-+=/\\:;"\'?'),
  [...tx('[]{}<>|~°^'), { tipo: 'apagar', largura: 1.5 }],
];

function linhaDeBaixo(camada: Camada): Tecla[] {
  return [
    camada === 'simbolos' ? { tipo: 'camada', camada: 'letras', rotulo: 'abc', largura: 1.5 } : { tipo: 'camada', camada: 'simbolos', rotulo: '?123', largura: 1.5 },
    camada === 'acentos' ? { tipo: 'camada', camada: 'letras', rotulo: 'abc', largura: 1.5 } : { tipo: 'camada', camada: 'acentos', rotulo: 'áé', largura: 1.5 },
    { tipo: 'espaco', largura: 5 },
    { tipo: 'desligar' },
    { tipo: 'fechar' },
    { tipo: 'enter', largura: 2 },
  ];
}

function tecladoNumerico(decimal: boolean, sinal: boolean): Tecla[][] {
  const v: Tecla = { tipo: 'vazio' };
  return [
    [...tx('789'), { tipo: 'apagar' }],
    [...tx('456'), sinal ? { tipo: 'sinal' } : v],
    [...tx('123'), decimal ? { tipo: 'texto', texto: ',' } : v],
    [decimal ? { tipo: 'texto', texto: '.' } : v, ...tx('0'), { tipo: 'enter', largura: 2 }],
    [{ tipo: 'desligar', largura: 2 }, { tipo: 'fechar', largura: 2 }],
  ];
}

// ícones em traço (24 × 24), como os de componentes.tsx
const ICONES = {
  teclado: 'M3 6.5h18v11H3z M6.5 10h.01 M10 10h.01 M14 10h.01 M17.5 10h.01 M8 14h8',
  tecladoDesligado: 'M3 6.5h18v11H3z M6.5 10h.01 M10 10h.01 M14 10h.01 M17.5 10h.01 M8 14h8 M3 3l18 18',
  descer: 'M6 9l6 6 6-6',
  apagar: 'M9 5h11v14H9l-6-7z M12.5 9.5l5 5 M17.5 9.5l-5 5',
  shift: 'M12 4l8 8h-4.5v7h-7v-7H4z',
  enter: 'M19 5v7H6 M10 8l-4 4 4 4',
};

function Desenho({ nome }: { nome: keyof typeof ICONES }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONES[nome]} />
    </svg>
  );
}

// ---------------- o componente ----------------

/** O teclado virtual das telas. Monte um só, dentro do ProvedorIdioma. */
export function TecladoVirtual() {
  const { t } = useIdioma();
  const [ligado, setLigado] = useState(tecladoLigado);
  const [movel] = useState(aparelhoMovel);
  const [campo, setCampo] = useState<Campo | null>(null);
  const [aberto, setAberto] = useState(false);
  const [camada, setCamada] = useState<Camada>('letras');
  const [shift, setShift] = useState<0 | 1 | 2>(0); // desligado, uma letra, travado
  const raiz = useRef<HTMLDivElement>(null);
  const flutuante = useRef<HTMLButtonElement>(null);
  const ligadoRef = useRef(ligado);
  ligadoRef.current = ligado;
  const campoRef = useRef(campo);
  campoRef.current = campo;

  const dentroDoTeclado = (alvo: EventTarget | null) =>
    alvo instanceof Node && (!!raiz.current?.contains(alvo) || !!flutuante.current?.contains(alvo));

  // foco, toque e saída dos campos, em toda a página
  useEffect(() => {
    // Abrir ou esconder o teclado muda o layout (a página ganha ou perde o espaço de baixo, o diálogo sobe ou desce).
    // Com o dedo ainda na tela, isso tiraria o alvo de debaixo dele e o clique cairia em outro lugar (no fundo do
    // diálogo, que o fecha, ou fora do botão "Cancelar"): enquanto há um toque, a mudança espera o clique acontecer.
    let tocando = false;
    let pendente: (() => void) | null = null;
    const agendar = (fn: () => void) => {
      pendente = tocando ? fn : null; // a mais nova vale (o clique pode ter focado outro campo)
      if (!tocando) fn();
    };
    const aoSoltar = () => {
      tocando = false;
      if (!pendente) return;
      // depois do click, que vem logo após o pointerup
      window.setTimeout(() => {
        const fn = pendente;
        pendente = null;
        fn?.();
      }, 0);
    };
    /** Mostra o teclado para o campo em foco, se houver um. */
    const sincronizar = () => {
      const el = document.activeElement;
      if (!digitavel(el)) {
        setCampo(null);
        setAberto(false);
        return;
      }
      setCampo(el);
      if (ligadoRef.current) {
        preparar(el);
        setAberto(true);
      }
    };
    const esconder = () => {
      if (!digitavel(document.activeElement)) setCampo(null);
      setAberto(false);
    };
    const aoFocar = (e: FocusEvent) => {
      if (dentroDoTeclado(e.target)) {
        // o foco nunca fica nas teclas: volta para o campo
        campoRef.current?.focus({ preventScroll: true });
        return;
      }
      agendar(digitavel(e.target) ? sincronizar : esconder);
    };
    const aoSair = (e: FocusEvent) => {
      if (dentroDoTeclado(e.relatedTarget)) return;
      if (digitavel(e.target)) restaurar(e.target);
      if (!digitavel(e.relatedTarget)) agendar(esconder);
    };
    const aoTocar = (e: PointerEvent) => {
      if (dentroDoTeclado(e.target)) return;
      tocando = true;
      // o campo tocado, ou o do rótulo tocado
      const rotulo = e.target instanceof Element ? e.target.closest('label') : null;
      const el = digitavel(e.target) ? e.target : rotulo && digitavel(rotulo.control) ? rotulo.control : null;
      if (!el) {
        agendar(esconder); // tocar fora fecha
        return;
      }
      if (!ligadoRef.current) return;
      // já agora, antes do foco, para o Windows não abrir o teclado dele
      preparar(el);
      if (document.activeElement === el) agendar(sincronizar); // reabre o teclado escondido
      else
        window.setTimeout(() => {
          if (document.activeElement !== el) restaurar(el); // o toque não chegou a focar o campo
        }, 600);
    };
    document.addEventListener('focusin', aoFocar, true);
    document.addEventListener('focusout', aoSair, true);
    document.addEventListener('pointerdown', aoTocar, true);
    document.addEventListener('pointerup', aoSoltar, true);
    document.addEventListener('pointercancel', aoSoltar, true);
    // a tela pode abrir já com um campo em foco (autoFocus)
    sincronizar();
    return () => {
      document.removeEventListener('focusin', aoFocar, true);
      document.removeEventListener('focusout', aoSair, true);
      document.removeEventListener('pointerdown', aoTocar, true);
      document.removeEventListener('pointerup', aoSoltar, true);
      document.removeEventListener('pointercancel', aoSoltar, true);
    };
  }, []);

  // o campo saiu da página (um diálogo fechou, a tela mudou) sem perder o foco antes
  useEffect(() => {
    if (!campo) return;
    const observador = new MutationObserver(() => {
      if (!campo.isConnected) {
        setCampo(null);
        setAberto(false);
      }
    });
    observador.observe(document.body, { childList: true, subtree: true });
    return () => observador.disconnect();
  }, [campo]);

  const visivel = ligado && aberto && !!campo;
  const numerico = !!campo && (ehNumero(campo) || ['numeric', 'decimal'].includes(modoOriginal(campo)));

  // a camada e o shift voltam ao começo a cada campo
  useEffect(() => {
    setCamada('letras');
    setShift(0);
  }, [campo]);

  // espaço embaixo da página e do diálogo para o teclado, e o campo rolado para cima dele
  useLayoutEffect(() => {
    const html = document.documentElement;
    const el = raiz.current;
    if (!visivel || !el || !campo) {
      html.classList.remove('teclado-aberto');
      html.style.removeProperty('--teclado-altura');
      return;
    }
    const ajustar = () => {
      const altura = el.offsetHeight;
      html.style.setProperty('--teclado-altura', `${altura}px`);
      html.classList.add('teclado-aberto');
      requestAnimationFrame(() => {
        if (!campo.isConnected) return;
        campo.scrollIntoView({ block: 'nearest' });
        const limite = window.innerHeight - altura - 12;
        const r = campo.getBoundingClientRect();
        if (r.bottom > limite) window.scrollBy({ top: r.bottom - limite });
      });
    };
    ajustar();
    const observador = new ResizeObserver(ajustar);
    observador.observe(el);
    return () => observador.disconnect();
  }, [visivel, campo, numerico]);

  useEffect(
    () => () => {
      document.documentElement.classList.remove('teclado-aberto');
      document.documentElement.style.removeProperty('--teclado-altura');
    },
    [],
  );

  const trocarLigado = useCallback((novo: boolean) => {
    setLigado(novo);
    ligadoRef.current = novo;
    try {
      localStorage.setItem(CHAVE, novo ? 'ligado' : 'desligado');
    } catch {
      // sem armazenamento: vale até recarregar
    }
    const el = campoRef.current;
    if (!el) return;
    if (novo) {
      // o inputmode="none" só vale ao focar de novo; o focusin prepara o campo e abre o teclado
      el.blur();
      el.focus({ preventScroll: true });
    } else {
      restaurar(el);
      setAberto(false);
    }
  }, []);

  // num type="number" não dá para escrever "12," nem "-" (o navegador apaga o valor) nem saber o cursor: o teclado
  // guarda o que foi digitado (o rascunho, mostrado no visor do teclado) e põe no campo o número que ele já forma
  const rascunho = useRef<{ el: Campo | null; texto: string }>({ el: null, texto: '' });
  const [, redesenhar] = useState(0);
  const rascunhoDe = (el: Campo) =>
    rascunho.current.el === el && mesmoNumero(rascunho.current.texto, el.value) ? rascunho.current.texto : el.value;
  const editar = (el: Campo, op: (e: Edicao) => Edicao | null) => {
    if (!ehNumero(el)) {
      aplicar(el, op(selecao(el)));
      return;
    }
    const texto = rascunhoDe(el);
    const nova = op({ valor: texto, inicio: texto.length, fim: texto.length });
    if (!nova) return;
    rascunho.current = { el, texto: nova.valor };
    redesenhar((n) => n + 1);
    const valor = normalizarNumero(nova.valor);
    if (valor !== el.value) definirValor(el, valor);
  };

  const aplicar = (el: Campo, nova: Edicao | null) => {
    if (!nova) return;
    if (nova.valor !== el.value) definirValor(el, nova.valor);
    posicionarCursor(el, nova.inicio);
    // se o React reescreveu o valor (onChange que formata), o cursor foi para o fim: põe de volta
    requestAnimationFrame(() => {
      if (el.value === nova.valor && document.activeElement === el) posicionarCursor(el, nova.inicio);
    });
  };

  const acionar = (tecla: Tecla) => {
    const el = campoRef.current;
    if (!el) return;
    const lim = limitesDe(el);
    switch (tecla.tipo) {
      case 'texto': {
        const maiuscula = shift > 0 && camada !== 'simbolos';
        const texto = maiuscula ? tecla.texto.toLocaleUpperCase('pt-BR') : tecla.texto;
        editar(el, (e) => inserir(e, texto, lim));
        if (shift === 1) setShift(0);
        return;
      }
      case 'espaco':
        editar(el, (e) => inserir(e, ' ', lim));
        return;
      case 'apagar':
        editar(el, (e) => apagar(e, lim));
        return;
      case 'sinal':
        editar(el, (e) => trocarSinal(e, lim));
        return;
      case 'shift':
        setShift((s) => (s === 0 ? 1 : s === 1 ? 2 : 0));
        return;
      case 'camada':
        setCamada(tecla.camada);
        return;
      case 'enter':
        if (el instanceof HTMLTextAreaElement) {
          editar(el, (e) => inserir(e, '\n', lim));
          return;
        }
        setAberto(false);
        enter(el);
        return;
      case 'fechar':
        setAberto(false);
        return;
      case 'desligar':
        trocarLigado(false);
        return;
      case 'vazio':
        return;
    }
  };

  // apagar segurado repete
  const repeticao = useRef<{ espera?: number; intervalo?: number }>({});
  const pararRepeticao = () => {
    clearTimeout(repeticao.current.espera);
    clearInterval(repeticao.current.intervalo);
    repeticao.current = {};
  };
  useEffect(() => pararRepeticao, []);
  useEffect(() => {
    if (!visivel) pararRepeticao();
  }, [visivel]);

  const pressionar = (e: EventoPonteiro, tecla: Tecla) => {
    e.preventDefault(); // não tira o foco do campo
    if (e.button !== 0 || noClique(tecla)) return;
    acionar(tecla);
    if (tecla.tipo === 'apagar') {
      pararRepeticao();
      repeticao.current.espera = window.setTimeout(() => {
        repeticao.current.intervalo = window.setInterval(() => acionar(tecla), 70);
      }, 450);
    }
  };

  const conteudo = (tecla: Tecla): { rotulo: ReactNode; aria?: string; classe?: string } => {
    const maiuscula = shift > 0 && camada !== 'simbolos';
    switch (tecla.tipo) {
      case 'texto':
        return { rotulo: tecla.rotulo ?? (maiuscula ? tecla.texto.toLocaleUpperCase('pt-BR') : tecla.texto) };
      case 'espaco':
        return { rotulo: t.teclado.espaco, aria: t.teclado.espaco, classe: 'especial' };
      case 'apagar':
        return { rotulo: <Desenho nome="apagar" />, aria: t.teclado.apagar, classe: 'especial' };
      case 'shift':
        return { rotulo: <Desenho nome="shift" />, aria: t.teclado.maiusculas, classe: `especial${shift === 2 ? ' travado' : ''}` };
      case 'sinal':
        return { rotulo: '±', aria: t.teclado.sinal, classe: 'especial' };
      case 'camada':
        return {
          rotulo: tecla.rotulo,
          aria: tecla.camada === 'simbolos' ? t.teclado.simbolos : tecla.camada === 'acentos' ? t.teclado.acentos : t.teclado.letras,
          classe: 'especial',
        };
      case 'enter':
        return { rotulo: campo instanceof HTMLTextAreaElement ? <Desenho nome="enter" /> : t.teclado.ok, aria: t.teclado.ok, classe: 'enter' };
      case 'fechar':
        return { rotulo: <Desenho nome="descer" />, aria: t.teclado.fechar, classe: 'especial' };
      case 'desligar':
        return { rotulo: <Desenho nome="tecladoDesligado" />, aria: t.teclado.desligar, classe: 'especial' };
      case 'vazio':
        return { rotulo: null, classe: 'vazio' };
    }
  };

  const decimal = !!campo && (modoOriginal(campo) === 'decimal' || (ehNumero(campo) && passoFracionado(campo.getAttribute('step'))));
  const lim = campo ? limitesDe(campo) : {};
  const sinal = !!campo && ehNumero(campo) && (lim.min === undefined || lim.min < 0);
  const linhas = numerico
    ? tecladoNumerico(decimal, sinal)
    : [...(camada === 'letras' ? LETRAS : camada === 'acentos' ? ACENTOS : SIMBOLOS), linhaDeBaixo(camada)];

  // num diálogo modal, o resto da página fica inerte: o teclado vai para dentro do diálogo
  const alvo = (campo?.closest('dialog[open]') as HTMLElement | null) ?? document.body;

  if (visivel) {
    return createPortal(
      <div
        ref={raiz}
        className={`teclado-virtual${numerico ? ' numerico' : ''}`}
        role="group"
        aria-label={t.teclado.rotulo}
        onPointerDown={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
      >
        {campo && ehNumero(campo) && (
          <div className="teclado-visor" aria-hidden="true">{rascunhoDe(campo) || '\u00a0'}</div>
        )}
        <div className="teclado-linhas">
          {linhas.map((linha, i) => (
            <div className="teclado-linha" key={i}>
              {linha.map((tecla, j) => {
                const { rotulo, aria, classe } = conteudo(tecla);
                return (
                  <button
                    key={j}
                    type="button"
                    tabIndex={-1}
                    className={`teclado-tecla${classe ? ` ${classe}` : ''}`}
                    style={{ flexGrow: tecla.largura ?? 1 }}
                    aria-label={aria}
                    aria-pressed={tecla.tipo === 'shift' ? shift > 0 : undefined}
                    disabled={tecla.tipo === 'vazio'}
                    onPointerDown={(e) => pressionar(e, tecla)}
                    onPointerUp={pararRepeticao}
                    onPointerLeave={pararRepeticao}
                    onPointerCancel={pararRepeticao}
                    onClick={(e) => {
                      // as que fecham o teclado, e o teclado físico ou leitor de tela (clique sem ponteiro)
                      if (noClique(tecla) || e.detail === 0) acionar(tecla);
                    }}
                  >
                    {rotulo}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>,
      alvo,
    );
  }

  // desligado: um botão discreto para ligar, só enquanto um campo tem o foco (nunca em celular)
  if (!ligado && campo && !movel) {
    return createPortal(
      <button
        ref={flutuante}
        type="button"
        tabIndex={-1}
        className="teclado-ligar"
        aria-label={t.teclado.ligar}
        title={t.teclado.ligar}
        onPointerDown={(e) => e.preventDefault()}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => trocarLigado(true)}
      >
        <Desenho nome="teclado" />
      </button>,
      alvo,
    );
  }
  return null;
}

/**
 * Teclas que escondem o teclado agem no clique, não ao encostar o dedo: sumir com o teclado enquanto o dedo ainda
 * está na tela faria o clique cair no que estava embaixo dele.
 */
const noClique = (tecla: Tecla) => tecla.tipo === 'enter' || tecla.tipo === 'fechar' || tecla.tipo === 'desligar';

function passoFracionado(passo: string | null): boolean {
  if (passo === null) return false;
  if (passo.trim().toLowerCase() === 'any') return true;
  const n = Number(passo);
  return !Number.isNaN(n) && !Number.isInteger(n);
}
