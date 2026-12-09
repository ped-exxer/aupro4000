# O que o programa do CLP precisa fazer

Para quem vai escrever o programa do S7-1200 da AUPRO4000 (fase 4 do [ROTEIRO](../ROTEIRO.md)). O MES **não comanda
a bancada**: ele só deixa disponível, no DB `MES`, o próximo pedido da fila. Partida, etapas, intertravamentos,
espera antes de devolver e paradas continuam sendo do programa do CLP.

O driver simulado do gateway ([apps/gateway/src/simulado.ts](../apps/gateway/src/simulado.ts)) faz exatamente o que está
descrito aqui. Ele é a referência executável: dá para ler o código dele ao lado deste texto.

## 1. O DB `MES`

Importe [docs/clp/MES.db](clp/MES.db) no TIA Portal: *External source files → Add new external file → Generate
blocks from source*. Esse arquivo é gerado a partir de `packages/contrato-clp` (`npm run db-mes`). Não edite os
deslocamentos à mão: se o layout precisar mudar, mude no contrato e gere de novo.

- O DB tem que ficar **sem** "Optimized block access" (o arquivo já declara isso).
- O DB é **retentivo**, inteiro (o arquivo já declara isso: não tem `NON_RETAIN`): o eco (`EcoSeq`) e o fim da OP (`OpConcluida` e o bloco dela) sobrevivem à queda de energia. Não marque o
  DB como não retentivo; a CPU tem memória retentiva de sobra para os 102 bytes.
- O número do DB pode ser qualquer um. A Loja acha o DB pela assinatura (botão "Procurar" na Configuração), e o
  gateway confere a assinatura antes de escrever.
- Nas propriedades da CPU: **"Permit access with PUT/GET communication from remote partner"**.

| Bytes | Quem escreve | Conteúdo |
|---|---|---|
| 0–23 | MES | `VidaMes`, `SeqPedido`, `NumeroOp` e os setpoints do próximo pedido |
| 24–31 | ninguém | reservado |
| 32–47 | CLP | vida, eco, resultado, estado, etapa, OP em produção, alarme |
| 48–81 | CLP | bloco da OP concluída (com `TempoResfriar` em 78) |
| 82–89 | CLP | ao vivo: `TemperaturaTq02` (TE-105a) e `TemperaturaReservatorio` (TE-105b) |
| 90–95 | ninguém | reservado |
| 96–101 | ninguém | assinatura (`16#4D45`, `4000.75`) |

O DB tem **102 bytes**. O programa do CLP **não escreve nos bytes 0–23**, e o MES não escreve nos bytes 32–101.

## 2. Vida

- `VidaClp`: some 1 a cada ciclo (ou a cada 100 ms). Se ficar parado por 5 s, o MES marca "comunicação perdida".
- `VidaMes`: o MES soma 1 a cada 0,5 s. Sugestão: se ficar parado por 5 s, **não pegue pedido novo** (termine a
  batelada atual normalmente).

## 3. Pegar o pedido ("recebi")

Quando a bancada estiver livre para começar uma batelada e a **produção estiver habilitada** pelo operador:

```
SE SeqPedido <> EcoSeq E NumeroOp <> 0 ENTÃO
    seq      := SeqPedido            // 1. copie o número do pedido primeiro
    receita  := NumeroOp e Sp*       // 2. copie os valores
    SE SeqPedido = seq ENTÃO         // 3. confira que o MES não trocou o pedido no meio da cópia
        SE receita fora das faixas → Resultado := motivo (1 a 5, tabela da seção 6.2)
        SENÃO SE bancada em falha  → Resultado := 6 (bancadaEmFalha); não começa nada
        SENÃO                        → Resultado := 0; OpExecucao := NumeroOp; começa a batelada
        EcoSeq := seq                // 4. ecoe a CÓPIA, no mesmo ciclo
    FIM   // senão: tente de novo no próximo ciclo
FIM
```

- **Ecoe a cópia** (`seq`), não o `SeqPedido` atual. O MES pode trocar o pedido disponível a qualquer momento antes
  do eco (reordenação, cancelamento), e é o eco que diz qual pedido você pegou.
- **Cópia e eco no mesmo ciclo.** Com isso, se o MES troca o pedido e a leitura seguinte não traz o eco do antigo,
  ele pode devolver o antigo à fila na hora.
- `NumeroOp = 0` quer dizer "nenhum pedido": não pegue nada.
- Faixas (dupla checagem; o MES já validou): volume 2–20 L, temperatura 40–65 °C, vazão 1–6 L/min, pressão
  1,5–3 bar. O motivo da recusa vai em `Resultado`, pela tabela da seção 6.2.
- **Produção desligada** pelo operador: **não pegue** o pedido, nem com a bancada em falha. Ele continua disponível
  ao CLP e é pego quando a produção for ligada.
- **Produção ligada e bancada em falha** (intertravamento ativo, `Alarme` <> 0 ou `Estado` = 3): **pegue e recuse**
  com `Resultado` = 6 (`bancadaEmFalha`). A recusa por faixa (1 a 5) tem prioridade: com a receita fora da faixa, o
  motivo é a faixa. Recusar é definitivo: a OP fica "recusada" (com o motivo nas telas do MES e no acompanhamento
  da Loja) e só volta a ser produzida se alguém pedir de novo (na Loja, **Produzir de novo**).
- Ao recusar com 6, **mantenha a falha publicada** em `Alarme` (ou `Estado` = 3) enquanto ela durar. O MES não
  oferece o pedido seguinte enquanto vê a bancada em falha depois de uma recusa 6 (a fila fica **retida**); sem
  isso, cada OP da fila seria oferecida e recusada em seguida. Na primeira leitura sem falha, o MES volta a oferecer
  o próximo pedido.

## 4. Durante a batelada

### 4.1 Rodadas do TQ-01

O TQ-01 tem **10 L** e **o envase só começa depois de o TQ-01 atingir a temperatura do pedido**. Um pedido maior que
o TQ-01 é feito em **rodadas** (15 L = 10 + 5; 20 L = 10 + 10; até 10 L, uma rodada só):

```
pressurizar (B1, PIC-103)                       // uma vez por batelada
PARA cada rodada (volume da rodada = mín(10 L, o que falta)):
    SE TIT-104 < SpTemperatura → aquecer (TZ-104) até a temperatura
    SE TIT-104 > SpTemperatura → resfriar até a temperatura (ver 4.2)
    transferir o volume da rodada para o TQ-02 (FIC-102 na SpVazao)
    // a B1 repõe o TQ-01 com água do reservatório: a próxima rodada parte da temperatura do reservatório
aguardar → devolver o TQ-02 ao reservatório (VY-01)  // uma vez por batelada
```

A última rodada termina quando o LIT-101 chega a `SpVolume`. A água da 1ª rodada perde um pouco de calor no TQ-02
enquanto a 2ª aquece (no simulador, ≈ 1 °C num pedido de 15 L a 65 °C); se isso tirar o produto da tolerância na
bancada, compensar (por exemplo, levar a última rodada um pouco acima) é decisão do programa do CLP.

### 4.2 Resfriar pelo trocador

A bancada tem resfriamento: com a **FV-105** aberta, o TQ-01 recircula pelo trocador de calor com o ventilador **M1**
(inversor **FY-105**). Se a água de partida (do reservatório, que esquenta com as bateladas devolvidas) estiver
**acima** da temperatura do pedido, a rodada resfria até a temperatura em vez de aquecer. Água já na temperatura vai
direto para a transferência.

### 4.3 O que o CLP publica

`Estado` (0 ocioso, 1 em produção, 2 parada, 3 em falha), `Etapa` (1 pressurizar, 2 aquecer, 3 transferir,
4 aguardar, 5 devolver, **6 resfriar**), `OpExecucao` e `Alarme` aparecem nas telas. Numa batelada em rodadas a
`Etapa` volta de 3 para 2 (ou 6) a cada rodada nova. O MES não decide nada com eles.

`Alarme` é o **intertravamento ativo** (tabela da seção 6.1; 0 = nenhum). O MES mostra o alarme na tela da Bancada,
registra quando ele começa e quando termina (na OP que estava em produção) e sugere o motivo ao apontar a parada.

**A cada ciclo**, mesmo ocioso, escreva no DB `MES`:

- `TemperaturaTq02` (byte 82, Real): °C do **TE-105a**, a água no TQ-02 (o produto pronto);
- `TemperaturaReservatorio` (byte 86, Real): °C do **TE-105b**, a água do reservatório.

Esses dois sensores **não existem** no DB `MB_Simulador`: só chegam ao MES por aqui. As outras variáveis de processo
ao vivo (TIT-104, LIT-101, PIT-103, FIT-102) o MES lê do DB `MB_Simulador`, que não muda.

A potência do resistor e a taxa de resfriamento do trocador ainda não são conhecidas: a estimativa de ciclo do MES
usa valores provisórios (`packages/dominio/src/ciclo.ts`: aquecer 1,4 s por °C e por litro, resfriar 8 s por °C e
por litro). Meça na bancada (os `Tempo*` do bloco da OP concluída servem para isso).

### 4.4 Rotação da bomba B1 (limite de 80 %)

A motobomba B1 (WEG 1,50 kW, 3475 rpm, inversor **FY-102**) é forte demais para a bancada. O programa do CLP a
limita a **80 % da rotação nominal** (≈ 2780 rpm; NSOLL 100 % = 13107) por uma **escala**: para a IHM, o
supervisório, o MES e as malhas PID a faixa continua **0–100 %**, mas 100 % na tela = 80 % real no motor (50 % na
tela = 40 % real ≈ 1390 rpm). O FB1 `FB_Inversor_G120` faz
`NSOLL = SP % × Vel_Max_Pct / 100 × 16384 / 100` e mostra `Vel_Pct = NIST % × 100 / Vel_Max_Pct`. O valor fica em
`DB_OP.Param.FY102_Vel_Max_Pct` (80.0); para mudar, troque o valor inicial e carregue o DB (100.0 = sem limite).
O `DB_OP` não é retentivo: o valor inicial novo vale a partir da próxima partida da CPU (ou de uma reinicialização
do DB).
O FY-105 (ventilador M1) não tem escala.

### 4.5 Escala do nível do TQ-02 (LIT-101)

O `SpVolume` e o `VolumeProduzido` dependem da escala do LIT-101 (VPT10). O FC2 `FC_Entradas_Processo` faz
`litros = MAX(0, (bruto + Nivel_Offset) × Nivel_Fator_L)`, com `DB_IHM.Param.Nivel_Offset` = −161.157 e
`DB_IHM.Param.Nivel_Fator_L` = 0.0522424 L por unidade do bruto (unidade não confirmada, provável Pa). Os valores vêm
da calibração em campo de 09/12/2026: reta pelos pontos de 5 % e 100 %, com 100 % = 25,00 L exatos no nível que o
usuário definiu como cheio, lido com o nível parado (o ponto de 50 % lê ~51,5 %; tabela em
`docs/instrumentos-notas.md`). O `DB_IHM` não é
retentivo: o valor inicial novo vale depois do download e de uma passagem STOP→RUN; sem parar a CPU, mude o valor
atual online (tabela de observação).

**TQ-02 cheio pelo LIT-101 (FC6).** Além do LSH-101, o FC6 `FC_Comandos_Intertravamentos` trata o TQ-02 como cheio
quando o LIT-101 está em status bom e `NIVEL_LITROS` ≥ `DB_OP.Param.Nivel_Max_L` (25,0 L = 100 %); libera abaixo de
`Nivel_Max_L − DB_OP.Param.Nivel_Histerese_L` (1,25 L, ou seja 23,75 L). Com ele ativo (`DB_OP.Interno.Nivel_Max_Ativa`):

- a B1 perde a permissão (`permBomba`, como o LSH-101): comando manual, seletora S1 e malhas da bomba caem (a seletora
  pede rearme), e a OP pausa por intertravamento nas etapas que usam a B1 (`DB_IHM.Status.Permissao_Bomba` = 0);
- a FV-102 fecha: o comando manual é zerado e `Sup_Hab_Valvula` e `Hab_PID_Valvula` ficam em 0. Sem isso o TQ-02
  continuaria enchendo pela pressão do TQ-01 com a B1 parada;
- alarme em `DB_IHM.Alarmes_W2` bit 12 (`DB_OP.Alarme.Nivel_Max_TQ02`; no DB30 em `Leitura.Alarmes_W2`) e código 7
  no MES (`nivelAltoTq02`, o mesmo do LSH-101). A IHM ainda não tem texto para esse bit;
- o setpoint da malha de nível (`SP_Nivel`) fica limitado a 23,75 L, para a malha não encher o TQ-02 até o corte.

Com o LIT-101 em status ruim o corte por software não atua (sem medida): fica só o LSH-101 (`%I0.5` e o corte por
fio pelo RA7). Os dois parâmetros ficam no `DB_OP` (otimizado, não retentivo); para mudar, troque o valor inicial e
carregue o DB.

### 4.6 Torre de sinalização (DV2520)

A torre IO-Link (ifm DV2520, AL1306 porta X0.5) acende **inteira numa cor só** (os 5 segmentos iguais), a do estado
de maior prioridade. Quem decide é a seção 7 do FC5 `FC_Acionamentos`:

| Prioridade | Estado | Torre (os 5 segmentos) | Código do byte |
|---|---|---|---|
| 1 | Falha grave: emergência, falha do FY-102 ou do FY-105, B1 ou M1 comandado sem girar | vermelho fixo | 16#04 |
| 2 | Alarme de processo: algum bit em `DB_IHM.Alarmes_W1`/`W2` que não é falha grave (intertravamento, instrumento ruim, seletora a rearmar) | âmbar piscando 1 Hz | 16#06 / 16#00 |
| 3 | Alguma carga ligada: bomba B1 (`SD FY102`), aquecedor (`SD TZ104`) ou arrefecimento M1 (`SD FY105`) | verde fixo | 16#02 |
| 4 | Pronta: sem alarme e nada ligado | branco fixo | 16#07 |

O âmbar pisca pelo próprio CLP: o FC5 alterna âmbar e apagado com o `Clock_1Hz` (a aparência da torre fica em 0,
fixo). O segmento azul de "malha PID ativa" da versão anterior deixou de existir; as malhas ativas aparecem na IHM.
O FC13 recalcula a coluna luminosa do `MB_Simulador` (verde, amarela, vermelha) do mesmo código de cor; branco não
existe lá (as três apagadas).

Formato da DV2520 no modo RGB (índice 684 = 1, padrão de fábrica; IODD ifm DeviceID 1075): 6 bytes de saída,
`%QB280`–`%QB285`, sem dados de entrada (`IOL_TORRE_IN` fica sem uso). Byte 0 = buzzer (a DV2520 não tem: fica 0);
bytes 1 a 5 = segmentos 5 (topo), 4, 3, 2 e 1 (base). Cada byte de segmento = aparência × 16 + cor; cor: 0 apagado,
1 azul, 2 verde, 3 ciano, 4 vermelho, 5 roxo, 6 âmbar, 7 branco, 8 limão; aparência: 0 fixo, 1/2/3 piscando
lento/médio/rápido. `IOL_TORRE_OUT0` (`%QD280`) leva os bytes 0–3 (o byte 0 é o mais significativo da DWord) e
`IOL_TORRE_OUT1` (`%QD284`) os bytes 4–7 (6 e 7 sem uso).

## 5. Terminar a batelada

No fim (concluída ou abortada), grave o bloco da OP concluída **com `OpConcluida` por último**:

```
ResultadoOp        := 1 (concluída) ou 2 (abortada)
VolumeProduzido    := L medidos no TQ-02 (LIT-101) no fim da transferência
TemperaturaProduto := °C do TE-105a (TQ-02) no fim da transferência da última rodada
TempoPressurizar, TempoAquecer, TempoResfriar, TempoTransferir, TempoDevolver := ms de cada etapa
                     // aquecer, resfriar e transferir: soma das rodadas; resfriar = 0 se não precisou
OpConcluida        := número da OP                       // por último
OpExecucao := 0; Estado := 0; Etapa := 0
```

O MES percebe a mudança de `OpConcluida` e registra a batelada. Gravar `OpConcluida` por último garante que,
quando o MES vê o número novo, os valores já são dessa OP.

Quando esvaziar o TQ-02 (direto, ou esperando um botão na bancada) é decisão sua: não muda nada no MES. A "OP
concluída" pode ser publicada no fim da transferência ou no fim da devolução; o simulador publica no fim da
devolução, quando a bancada fica livre.

## 6. Códigos de `Alarme` e de `Resultado`

**Proposta, a confirmar com o programa do CLP** (decisão 9 do ROTEIRO). Os números ficam num lugar só,
`packages/contrato-clp/src/codigos.ts`: o simulador, o MES e os comentários do `MES.db` saem de lá. Se o programa
precisar de outro código, mude lá e gere o `MES.db` de novo.

### 6.1 `Alarme` (Word, byte 46)

O intertravamento **ativo agora**; **0 quando não há nenhum**. Com mais de um ativo, publique o de **menor código**
(a tabela está em ordem de gravidade). Quando a condição some, volte a 0 (o 14, tempo-limite da etapa, só quando o
operador retoma). Não é um histórico: quem guarda o
histórico é o MES, que registra cada mudança.

| Código | Nome no contrato | O que é | No P&ID / projeto elétrico |
|---|---|---|---|
| 0 | `nenhum` | Sem alarme | — |
| 1 | `emergencia` | Botão de emergência | `%I1.4` (folha 4) |
| 2 | `pressaoAltaTq01` | Pressão alta no TQ-01 | PSH-103 (3,8 bar) |
| 3 | `temperaturaAltaTq01` | Temperatura alta no TQ-01 | TSH-104 |
| 4 | `nivelBaixoTq01` | TQ-01 sem nível (resistência a seco) | LSL-104 |
| 5 | `semVazaoB1` | B1 ligada sem vazão | FSL-102 |
| 6 | `nivelBaixoReservatorio` | Reservatório sem água | LSL do reservatório |
| 7 | `nivelAltoTq02` | TQ-02 cheio | LSH-101, ou LIT-101 ≥ 25 L (`DB_OP.Param.Nivel_Max_L`, FC6) |
| 8 | `nivelBaixoTq02` | TQ-02 sem nível quando deveria ter produto | LSL-101 |
| 9 | `faltaArInstrumento` | Falta de ar de instrumento (reservado: o programa ainda não lê o PTT-106) | PTT-106 |
| 10 | `falhaInversorB1` | Falha do inversor da bomba B1 | FY-102 (`%I1.2`) |
| 11 | `falhaInversorM1` | Falha do inversor do ventilador M1 | FY-105 (`%I1.3`) |
| 12 | `instrumentoRuim` | Instrumento PROFIBUS PA das malhas da OP com status ruim | Vivace (PROFIBUS PA) |
| 13 | `conflitoMalhasB1` | Mais de uma malha pedindo a bomba B1 | Malhas do OB30 |
| 14 | `tempoLimiteEtapa` | A etapa passou do tempo-limite; fica até o operador retomar | — |

- Quando publicar cada um (limite do PTT-106, em que momento o LSL-101 é falha e não o estado normal do tanque vazio)
  é do programa do CLP; o P&ID não dá esses valores (pendências em `docs/instrumentos-notas.md`).
- O que o alarme faz na bancada (desligar a B1, a resistência, fechar a FV-102, abortar ou só pausar a batelada)
  também é do programa. O MES só mostra e registra. Se a batelada for abandonada, publique a OP como **abortada**
  (seção 5).
- Código fora da tabela: o MES registra o número assim mesmo e a tela mostra o número.

### 6.2 `Resultado` (Int, byte 36)

Do pedido que você pegou. Grave junto com o eco (`EcoSeq`), no mesmo ciclo.

| Código | Nome no contrato | Quando |
|---|---|---|
| 0 | `aceito` | Pedido aceito: a batelada começa |
| 1 | `foraDaFaixa` | Receita fora das faixas: mais de um campo, ou sem dizer qual |
| 2 | `volumeForaDaFaixa` | Só `SpVolume` fora de 2–20 L |
| 3 | `temperaturaForaDaFaixa` | Só `SpTemperatura` fora de 40–65 °C |
| 4 | `vazaoForaDaFaixa` | Só `SpVazao` fora de 1–6 L/min |
| 5 | `pressaoForaDaFaixa` | Só `SpPressao` fora de 1,5–3 bar |
| 6 | `bancadaEmFalha` | Produção ligada e bancada em falha quando o pedido foi pego (seção 3); a faixa (1–5) tem prioridade |

O MES guarda o código na OP recusada e no registro `clp_recusou` (`Resultado <código>`); a tela mostra o motivo.
Depois de um 6, o MES retém a fila enquanto a bancada continuar em falha (seção 3).

## 7. Como testar sem a Loja inteira

1. Com a Loja no ar e a Configuração em "Bancada (S7)", com o IP, rack 0 e slot 1, clique em **Procurar** para
   achar o DB e depois em **Salvar**.
2. No menu Bancada, confira "Conectado" e "CLP respondendo".
3. Crie uma OP manual em Fila (PCP) e veja `NumeroOp`/`SeqPedido` mudarem no DB (tabela de observação no TIA).
4. Mude `EcoSeq` à mão para o valor de `SeqPedido`: a OP passa a "Em produção". Escreva o bloco da OP concluída:
   ela passa a "Produzida".
5. Escreva um código em `Alarme` (2, por exemplo): a tela da Bancada mostra o alarme e os registros ganham o início;
   volte a 0 e aparece o fim.

No simulador (sem bancada), a falha "alarme" faz o mesmo: `POST /api/admin/simulador/falha` no MES com
`{ "falha": "alarme", "alarme": 2 }` publica o intertravamento, põe o CLP "em falha" e para a batelada onde está, até
`{ "falha": "nenhuma" }`.
