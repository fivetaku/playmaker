[English](README.md) | [한국어](README.ko.md) | [中文](README.zh.md) | [日本語](README.ja.md) | Español

# playmaker (플레이메이커)

<p align="center">
  <img src="assets/playmaker-hero-01.png" alt="playmaker" width="320">
</p>

> **Un tablero de objetivos en vivo dentro de Claude Code: ve hasta dónde llegó tu objetivo, qué está en curso y qué te está esperando.**

goaljaby marca el gol; playmaker lee todo el partido. playmaker es un mod de Claude Code que lee los registros de una carpeta de objetivo de goaljaby y los muestra en un panel lateral. Al abrirse enseña primero **lo que necesita una respuesta tuya**, escrito en lenguaje sencillo, y respondes pulsando un botón. Al lado aparecen las etapas del objetivo con su nombre, para que veas cuánto ha avanzado. No necesitas saber programar; cuando quieras ver cada tarea, la pestaña **작업판** (tablero de tareas) tiene el tablero de en espera · en curso · hecho.

[Inicio rápido](#inicio-rápido) • [Lo que ves](#lo-que-ves) • [Lo que lee](#lo-que-lee) • [Comandos](#comandos) • [Requisitos](#requisitos)

---

## Inicio rápido

### 1. Añade el marketplace

```
/plugin marketplace add https://github.com/fivetaku/gptaku_plugins.git
```

### 2. Instala

```
/plugin install playmaker
```

Codex: `codex plugin marketplace add fivetaku/gptaku_plugins` y después `codex plugin add playmaker@gptaku-plugins`.

### 3. Reinicia Claude Code

### 4. Abre el tablero

```
/playmaker
```

playmaker busca hasta dos niveles por debajo de la carpeta actual y abre la carpeta de objetivo modificada más recientemente. Si hay un objetivo en curso modificado en los últimos 7 días, el tablero se abre solo al iniciar la sesión. También se abre al empezar un objetivo con `/goal` (incluido el `/goal` que goaljaby envía tras tu aprobación).

Para que el tablero no se abra al iniciar la sesión, define `PLAYMAKER_AUTO_OPEN=0` (`/playmaker` y `/goal` lo siguen abriendo).

---

## Lo que ves

```
동네 빵집 예약 페이지
5단계 중 3단계가 끝났습니다.
지금 답하실 부탁이 한 가지 있습니다.
[한눈에 1] [작업판] [브라우저로 열기] [✕ 닫기]

내 차례 1                                      어디까지 왔나
╭──────────────────────────────────────────╮   ✓ 1. 첫 화면
│ 예약 확인 문자를 지금 켤까요?            │   ✓ 2. 예약 받기
│ 켜면 문자 한 통마다 요금이 나갑니다.     │   ✓ 3. 관리 화면
│                                          │   ● 4. 문자 알림 (내 답을 기다림)
│ ● 켜 주세요: 예약마다 문자가 나갑니다    │   · 5. 공개
│ ○ 나중에 켤게요: 문자 없이 먼저 엽니다   │   ⚑ 다 되면: 손님이 예약하고
╰──────────────────────────────────────────╯      확인 문자를 받는다
[고른 답 1개 보내기] 이 대화로 보냅니다.
```

Las etiquetas propias del tablero están en coreano (한눈에 = de un vistazo, 작업판 = tablero de tareas, 내 차례 = tu turno, 고른 답 보내기 = enviar las respuestas elegidas, 어디까지 왔나 = cuánto se ha avanzado, 다 되면 = cuando esté terminado). Las peticiones, las respuestas y los nombres de las etapas se muestran tal como están en tu carpeta de objetivo, en cualquier idioma. El mensaje que el tablero envía a la sesión también está en coreano, con una línea que pide a la IA que responda en el idioma que vienes usando.

- **Tu turno va primero.** Las dos líneas de arriba dicen cuántas etapas están terminadas y si hay algo esperando tu respuesta. Solo dicen lo que se ha contado, nunca «ya casi está».
- **Responde pulsando.** Cada petición que la IA dejó al detenerse muestra por qué importa, cómo hacerlo, las respuestas que puedes elegir con lo que pasa con cada una, y el día en que se preguntó. Elige varias y envíalas juntas; entran directamente en esta sesión.
- **Una comprobación más para las respuestas difíciles de deshacer.** Si una respuesta cuesta dinero, sale hacia otras personas o no se puede revertir, el tablero enumera todo lo que vas a enviar y pregunta una vez más.
- **Bloqueado mientras se atiende tu respuesta.** No se envía nada nuevo hasta que la IA la atiende, así no se acumulan instrucciones contradictorias. El bloqueo se abre cuando la IA actualiza los registros: las peticiones resueltas desaparecen y las aplazadas se quedan con el día en que las aplazaste. También puedes elegir no esperar. Si tienes el mismo objetivo abierto en dos ventanas, responde solo en una.
- **Pregunta si tienes dudas.** Pulsa **쉽게 설명해 줘** (explícamelo fácil) o **아직 필요한지 확인해 줘** (comprueba si todavía hace falta) y la IA responde en la sesión.
- **Cuánto se ha avanzado.** Las etapas aparecen en orden y por su nombre; pulsa una para desplegar su descripción y sus tareas. En un panel estrecho aparecen debajo de tus peticiones.
- **Cuando nada se mueve.** Si el objetivo aún no ha empezado, o sus registros llevan un rato sin cambiar, el tablero te dice qué escribir en la conversación para que avance.
- **Objetivos sin peticiones escritas.** Si solo hay una nota que dice que el trabajo está bloqueado, aparece como **확인이 필요한 기록** (una nota por revisar), con un botón que pide a la IA que la investigue y la explique con palabras sencillas.
- **Cuando todo está terminado**, solo quedan las cosas que vale la pena ver con tus propios ojos, cada una con un botón que pregunta cómo verlas. Si queda una comprobación que solo puedes hacer tú, el tablero la muestra primero y no da el objetivo por terminado.
- **Tablero de tareas.** El tablero de tarjetas en espera · en curso · hecho. Pulsa una tarjeta para ver las acciones que corresponden a su estado, o usa **직접 쓰기…** (escribir tus propias palabras). Un botón cambia a una lista de comprobación por hito.
- **En vivo.** Los cambios en la carpeta de objetivo aparecen en menos de 3 segundos (2 en el navegador). playmaker solo lee los registros; la IA los actualiza.
- **Abrir en el navegador · Cerrar.** **브라우저로 열기** abre la misma pantalla en tu navegador predeterminado. **✕ 닫기** oculta el panel y la línea sobre el prompt; `/playmaker` los vuelve a mostrar.
- **Avisa cuando los registros no coinciden.** Si PLAN.md y PROGRESS.md se contradicen, o no se puede leer el encabezado de una etapa, el tablero muestra ⚠ en lugar de adivinar, junto con lo que debes escribir para que se corrija.

---

## Lo que lee

| En pantalla | De dónde se lee |
|---|---|
| Etapas y tareas | Lista por hito en PLAN.md: `- [>] M2-T1: tarea` (`[ ]` en espera · `[>]` en curso · `[x]` hecho · `[!]` necesita a una persona). Sin esa lista, el estado se deduce de PROGRESS.md y las tarjetas deducidas se ven atenuadas |
| Tu turno | Bloques marcados con `[!]` bajo `## Requests` en PROGRESS.md. Los escribe goaljaby 0.12+ |
| Notas por revisar | Líneas `BLOCKED:` en PROGRESS.md (las tachadas con `~~` están resueltas) y tareas marcadas con `[!]` sin una petición |
| Lo que vale la pena ver tú | `## Human Checks` en VALIDATION.md. Los elementos con `(blocks completion)` aparecen como comprobaciones sin las que el objetivo no puede terminar |

Una petición tiene este aspecto. Escríbela igual en una carpeta de objetivo hecha a mano y aparecerá.

```
## Requests

- [!] Q1 · M4-T2 · 2026-12-31
  - Request: Shall we turn on booking confirmation texts now?
  - Why: Every text message costs money once it is on.
  - Answers: Turn it on (a text goes out for every booking) | Later (we open without texts)
  - Caution: "Turn it on" sends real text messages and costs money.
```

Los objetivos en coreano usan `## 부탁` con `부탁` · `이유` · `방법` · `답` · `주의`; todos los demás idiomas usan los nombres en inglés de arriba. También lee PLAN en forma de tabla (`| M1a nombre | alcance |`) y encabezados `### M2 nombre`.

### Integración con insane-loop

Si el `LOOP.md` de este objetivo (el diario de insane-loop) está en la carpeta de objetivo o hasta dos carpetas por encima, el tablero de tareas y la línea sobre el prompt muestran una línea más, por ejemplo `루프 회차 3 · 검증 4/6 · 사다리 2단` (ronda del bucle, validaciones superadas, escalón). Lo que el bucle se detuvo a preguntar aparece en la primera pantalla, en tu turno o en las notas por revisar. Las tarjetas del tablero de tareas suman **접근 바꿔서 다시** (reintentar con otro enfoque, en tareas en curso) y **DoD 다시 판정** (volver a comprobar la definición de terminado, en tareas hechas). Un `LOOP.md` que pertenece a otro objetivo no se adjunta; si no hay uno legible, solo falta la línea del bucle.

---

## Comandos

| Comando | Qué hace |
|---|---|
| `/playmaker` | Busca la carpeta de objetivo más reciente bajo la carpeta actual y abre el tablero |
| `/playmaker <carpeta>` | Abre el tablero de una carpeta de objetivo concreta |
| `/playmaker web [carpeta]` | Arranca el tablero en el navegador (abajo) y muestra su dirección |

El comando también devuelve un resumen en texto, así que sirve donde no se puede dibujar un panel.

---

## Requisitos

- [Claude Code](https://code.claude.com/docs/en/plugins/mods/overview) **v2.1.295+** (mods), en la terminal o en la pestaña Code de la app de escritorio
- En la terminal, el panel se acopla junto a la conversación en `/tui fullscreen` con 110+ columnas; si no, se abre sobre el prompt. Para abrirse por sí solo necesita 144+ columnas la primera vez; después de abrirlo una vez con `/playmaker`, bastan 110
- En los hosts que no dibujan paneles (Paseo, `claude -p`, sesiones en la nube, la extensión de VS Code anterior a 2.1.299) `/playmaker` responde con un resumen en texto, y `/playmaker web` sirve el mismo tablero como página web local (solo 127.0.0.1, se actualiza cada 2 segundos, requiere Node 22.18+). En un ordenador compartido por varias cuentas, quienes usen las otras cuentas también pueden abrir esa dirección y enviar respuestas mientras el tablero web esté en marcha
- **Paseo:** playmaker detecta que se ejecuta en Paseo, arranca el tablero web cuando hay un objetivo en curso y lo abre como pestaña del navegador de Paseo (la reutiliza después; basta con moverla una vez a una división a la derecha). Las respuestas van a la sesión que abrió el tablero o, si reanudas este objetivo con `/goal` en otra sesión, a esa; pulsa **받는 곳** (destinatario) para elegir otra
- **Codex:** no hay panel, así que el mismo tablero se abre como página web local. Pide a Codex que abra el tablero y te dará la dirección; las respuestas que elijas van a esa conversación de Codex. El tablero sigue activo mientras esa conversación esté abierta
- En la terminal, los clics del ratón funcionan en `/tui fullscreen`; si no, pulsa Ctrl+X y luego Tab para entrar en el panel y usa las flechas y Enter

### Funciona mejor con

| Plugin | Qué añade |
|--------|--------------|
| `goaljaby` 0.12+ | Escribe peticiones en lenguaje sencillo cuando se detiene. 0.7+ escribe la lista por tarea |
| `insane-loop` 0.6+ | Escribe peticiones en el mismo formato cuando el bucle espera una decisión |

---

## Licencia

MIT · [Aviso legal](DISCLAIMER.md)

---

<div align="center">

**Marca con goaljaby. Lee el partido con playmaker.**

</div>
