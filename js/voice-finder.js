/**
 * "Descubre tu voz" — the voice-type finder (docs/66-VOICE-TYPE-FINDER.md).
 *
 * Five short steps on the microphone — speak, a siren, the lowest and the
 * highest comfortable note, a familiar song — then an honest, provisional
 * answer: the comfortable band in notes, the register shift if it was heard
 * both ways, and the two classical voice types that pattern resembles, never
 * one (js/voice-type.js decides; this file only asks, listens and shows).
 *
 * Rules it keeps:
 * - **No gender question.** The names describe where a voice moves, not who
 *   has it, and the page says so.
 * - **No label under 16, while a voice is changing, or on a hoarse day.**
 * - **One microphone.** It borrows the app's practice engine (never a second
 *   getUserMedia, which mutes the first on iOS), unlocks audio inside the tap,
 *   chains the engine's status callback and gives both callbacks back on close.
 * - **The voice stays here.** Frames live in memory while the dialog is open;
 *   only the result (names, band, date) is kept, on this device, per profile
 *   (VTStorage.setVoiceType). Sharing is js/voice-share.js, which hears nothing.
 * - **Plans follow the band.** "Empezar mi plan" sets the exercises' octave and
 *   runs a set through js/session-sets.js like any goal set.
 *
 * Copy lives here, in both languages, as js/session-sets.js keeps its own.
 */
(function (global) {
  "use strict";

  const doc = global.document;
  const $ = (sel, root) => (root || doc).querySelector(sel);

  const COPY = {
    es: {
      close: "Cerrar",
      introTitle: "¿Qué tipo de voz tienes?",
      introLead: "Cinco pasos cortos, unos 4 minutos. Medimos dónde se mueve tu voz con comodidad y te decimos a qué voces clásicas se parece. Es una estimación honesta, no un diagnóstico.",
      qAge: "Tu edad",
      ageU16: "Menos de 16",
      age1624: "16 a 24",
      age25: "25 o más",
      ageNone: "Prefiero no decirlo",
      qTraining: "¿Has estudiado canto?",
      trNone: "Nunca",
      trChoir: "Coro o algunas clases",
      trLessons: "Clases 2 años o más",
      qToday: "Marca si te pasa",
      changing: "Mi voz está cambiando (adolescencia o tratamiento hormonal)",
      hoarse: "Hoy tengo la voz ronca o cansada",
      noGender: "No te preguntamos si eres hombre o mujer: los nombres clásicos describen dónde se mueve una voz, no quién la tiene.",
      tipQuiet: "Busca un sitio tranquilo y pon el teléfono a un palmo de la boca. Tu voz no sale de este dispositivo.",
      begin: "Empezar la prueba",
      iKnow: "Ya sé mi tipo de voz",
      needAnswers: "Responde las dos preguntas para empezar.",
      restTitle: "Mejor otro día",
      restBody: "Con la voz ronca o cansada la prueba mediría el cansancio, no tu voz. Descansa y vuelve cuando esté bien.",
      restCare: "Si la ronquera dura más de cuatro semanas, consulta a un otorrino, foniatra o logopeda; antes, si cantar te duele, te cuesta respirar o tragar, o usas la voz para trabajar.",
      gotIt: "Entendido",
      back: "Volver",
      stepOf: "Paso {n} de {total}",
      start: "Empezar",
      listening: "Te escucho…",
      done: "Listo",
      redo: "Repetir",
      skip: "Saltar",
      next: "Siguiente",
      seeResult: "Ver mi resultado",
      changed: "¡Cambió!",
      changedAria: "Toca cuando notes que la voz cambia o se rompe",
      tapsFelt: "Marcaste {n} cambio(s).",
      timeLeft: "Quedan {s} s",
      micStarting: "Abriendo el micrófono…",
      noteNow: "Ahora: {note}",
      silence: "Aún no te oigo. Acércate al micrófono.",
      skipNeeded: "Sin este paso no podremos estimar tu voz.",
      paused: "La prueba se pausó al salir de la página. Toca Empezar para seguir.",
      speakTitle: "Habla con tu voz de siempre",
      speakBody: "Lee en voz alta, sin prisa y sin cambiar tu voz:",
      speakText: "«Hoy quiero conocer mi voz. La escucho, la cuido y la dejo sonar tranquila, sin empujar.»",
      speakDone: "Hablas alrededor de {note}.",
      speakNone: "No te oímos hablar lo suficiente. Puedes repetir o seguir.",
      glideTitle: "Una sirena suave",
      glideBody: "Con una «u» o con los labios vibrando (brrr), sube despacio de grave a agudo y vuelve a bajar, como una sirena. Si notas que la voz cambia o se rompe, toca «¡Cambió!». Es justo lo que buscamos.",
      glideDone: "Oímos tu cambio de registro cerca de {note}, al subir y al bajar.",
      glideOne: "Oímos un cambio en una sola dirección; no lo usaremos. No pasa nada.",
      glideNone: "No oímos un cambio claro. Es normal: muchas voces lo pasan suave.",
      lowTitle: "Tu nota grave cómoda",
      lowBody: "Desliza la voz hacia abajo y quédate en la nota más grave que te salga limpia, sin rascar ni apretar. Sostenla un segundo.",
      lowDone: "Tu nota grave cómoda: {note}.",
      lowNone: "No oímos una nota sostenida un segundo. Repite y quédate quieto en la nota.",
      highTitle: "Tu nota aguda cómoda",
      highBody: "Ahora sube y quédate en la nota más aguda que te salga sin forzar ni gritar. Si la voz se vuelve más ligera, vale. Sostenla un segundo.",
      highDone: "Tu nota aguda cómoda: {note}.",
      highNone: "No oímos una nota sostenida un segundo. Repite y sostenla sin forzar.",
      heldStalled: "Tu dispositivo se detuvo un momento mientras cantabas y nos perdimos parte de la nota. Repítela, y si vuelve a pasar, cierra otras apps.",
      songTitle: "Canta «Cumpleaños feliz»",
      songBody: "En el tono que te salga natural, sin pensarlo. Con la primera estrofa basta.",
      songDone: "Tu canción se movió alrededor de {note}.",
      songNone: "No oímos suficiente melodía. Puedes repetir o seguir.",
      stepNoisy: "Se oía mucho sonido de fondo (tele, voces o un ventilador), y eso puede tapar o mover tus notas. Si puedes, repite en un sitio más tranquilo.",
      resultNoisy: "Parte de la prueba se grabó con mucho sonido de fondo, que puede tapar o mover notas. Tómalo como una primera estimación y repite la prueba en un sitio tranquilo para confirmarla.",
      insNoisy: "Se oía mucho sonido de fondo, y eso puede haber tapado tus notas.",
      resultKicker: "Tu voz hoy se parece a",
      resultKickerPast: "El {date} tu voz se parecía a",
      provisional: "Provisional",
      alsoNear: "también cerca de {name}",
      manualKicker: "Elegiste",
      manualNote: "Sin medir: tu plan usa el rango típico de esta voz. Haz la prueba cuando quieras para ajustarlo.",
      devBody: "Tu voz está en desarrollo: todavía no tiene sentido ponerle nombre. Hoy cantas con comodidad entre {low} y {high}; tu plan se elige a partir de ese rango. Repite la prueba en un mes.",
      devBodyPast: "Tu voz estaba en desarrollo: todavía no tenía sentido ponerle nombre. El {date} cantabas con comodidad entre {low} y {high}; tu plan se elige a partir de ese rango. Repite la prueba en un mes.",
      unclearBody: "Hoy cantas con comodidad entre {low} y {high}, pero lo que oímos en conjunto (tus notas sostenidas, tu canción, tu cambio de registro y tu voz al hablar) no se parece lo bastante a ninguno de los seis tipos clásicos que conoce esta prueba, o sus partes apuntan a voces distintas. Pasa con voces muy graves o muy agudas, y cuando el micrófono oye mal una nota (a veces una octava de más o de menos). Por eso no damos nombre. Tu plan se elige a partir de tu rango. Repite la prueba otro día, en un sitio tranquilo; para un nombre fiable, un profesor de canto puede oírte en persona.",
      unclearBodyPast: "El {date} cantabas con comodidad entre {low} y {high}, pero lo que oímos en conjunto (tus notas sostenidas, tu canción, tu cambio de registro y tu voz al hablar) no se parecía lo bastante a ninguno de los seis tipos clásicos que conoce esta prueba, o sus partes apuntaban a voces distintas. Pasa con voces muy graves o muy agudas, y cuando el micrófono oye mal una nota (a veces una octava de más o de menos). Por eso no damos nombre. Tu plan se elige a partir de tu rango. Repite la prueba otro día, en un sitio tranquilo; para un nombre fiable, un profesor de canto puede oírte en persona.",
      dayPast: "Prueba del {date}",
      insTitle: "Necesitamos oír un poco más",
      insBody: "Para estimar tu voz necesitamos una nota grave y una aguda sostenidas un segundo, con al menos media octava entre ellas. Repite la prueba en un sitio tranquilo, más cerca del micrófono.",
      factRange: "Rango cómodo hoy",
      factRangePast: "Rango cómodo ese día",
      factTypical: "Rango típico de esta voz",
      factRangeVal: "{low} – {high} ({n} semitonos)",
      factStanding: "Frente a otras pruebas",
      standingAbove: "más amplio que al menos el {below} % de {tests} pruebas de rango hechas con otra app de móvil ({year})",
      standingLowest: "menos de una octava, como el {share} % de {tests} pruebas de rango hechas con otra app de móvil ({year})",
      standingOwn: "más amplio que el {below} % de {tests} primeras pruebas hechas aquí",
      standingOwnLowest: "entre los más estrechos de {tests} primeras pruebas hechas aquí",
      factShare: "Tu tipo entre otras pruebas",
      shareVal: "{name} salió primero en el {share} % de {tests} primeras pruebas hechas aquí",
      shareValUnder: "{name} salió primero en menos del 1 % de {tests} primeras pruebas hechas aquí",
      factSong: "Tu canción",
      factShift: "Cambio de registro",
      factShiftVal: "cerca de {note}, al subir y al bajar",
      factShiftNone: "no lo oímos claro en las dos direcciones",
      factFelt: "Lo notaste cerca de",
      factSpeak: "Al hablar",
      around: "alrededor de {note}",
      factZone: "Zona de tu voz",
      zone: { low: "grave", midLow: "media-grave", mid: "media", midHigh: "media-aguda", high: "aguda" },
      honest: "<strong>Estimación orientativa, no un diagnóstico.</strong> Aún no hemos medido cuántas veces coincide esta prueba con un profesor de canto. Hoy tu voz se mueve con más comodidad entre <strong>{low} y {high}</strong>{shift}. Ese patrón se parece al de las voces que en canto clásico se llaman <strong>{names}</strong>. {split}",
      honestPast: "<strong>Estimación orientativa, no un diagnóstico.</strong> Aún no hemos medido cuántas veces coincide esta prueba con un profesor de canto. El {date} tu voz se movía con más comodidad entre <strong>{low} y {high}</strong>{shift}. Ese patrón se parecía al de las voces que en canto clásico se llaman <strong>{names}</strong>. {split}",
      honestAfter: "El rango y el cambio de registro varían con la práctica, la edad, el cansancio, la hora del día y los cambios hormonales. Si las notas que te mostramos están una octava por encima o por debajo de lo que cantaste, el micrófono se equivocó: repite la prueba. Los ejercicios se eligen a partir de tu rango medido, no de la etiqueta. Repite la prueba en 4 a 8 semanas.",
      honestShift: ", y su cambio de registro aparece cerca de <strong>{note}</strong>",
      honestShiftPast: ", y su cambio de registro aparecía cerca de <strong>{note}</strong>",
      splitLow: "Con un micrófono de teléfono y unos minutos no podemos distinguir entre ellas: un profesor suele necesitar meses de clases, con la voz ya coordinada.",
      splitMedium: "Ponemos {first} delante porque tienes clases, oímos tu cambio de registro al subir y al bajar, y una prueba de otro día dio lo mismo. Aun así, un micrófono de teléfono no sustituye a un profesor, que suele necesitar meses de clases para decidirlo.",
      care: "Si la ronquera dura más de cuatro semanas, consulta a un otorrino, foniatra o logopeda; antes, si cantar te duele, te cuesta respirar o tragar, o usas la voz para trabajar.",
      planK: "Tu plan",
      planMeta: "{min} min · {n} ejercicios",
      octaveUp: "Los ejercicios irán una octava más arriba (+1). Puedes cambiarlo en cada ejercicio.",
      octaveSame: "Los ejercicios quedan en su octava (0).",
      planAbove: "La nota más aguda del plan ({note}) queda {n} semitono(s) por encima de lo que sostuviste con comodidad: si te cuesta, sáltala.",
      planAboveOctave: "La nota más aguda del plan ({note}) queda {n} semitonos por encima de lo que sostuviste: más de una octava. Si el micrófono te oyó una octava más grave, repite la prueba; si no, salta las notas que te cuesten.",
      planStart: "Empezar mi plan",
      speechPlanK: "Para tu voz hablada",
      speechPlanStart: "Probar «{name}»",
      shareK: "Comparte tu resultado",
      shareLead: "La imagen se crea en tu dispositivo. Lleva tu rango y los nombres, nunca tu voz.",
      shareLeadLabel: "La imagen se crea en tu dispositivo. Lleva tu rango y, si quieres, los nombres; nunca tu voz.",
      shareLeadRange: "La imagen se crea en tu dispositivo. Lleva tu rango, nunca tu voz.",
      shareLabel: "Incluir los nombres de voz en la imagen",
      shareImage: "Compartir imagen",
      shareDownload: "Descargar imagen",
      shareCopy: "Copiar texto",
      shareCopied: "Texto copiado.",
      shareSaved: "Imagen descargada. Si no aparece, mantén pulsada la vista previa para guardarla.",
      shareShown: "Mantén pulsada la imagen para guardarla.",
      shareFail: "Este navegador no pudo crear la imagen. Usa «Copiar texto».",
      shareCopyFail: "No se pudo copiar. Selecciona el texto y cópialo:",
      shareText: "Mi voz hoy se parece a {names} (rango cómodo {range}). Estimación orientativa, no un diagnóstico; aún no se ha medido cuántas veces coincide con un profesor de canto. ¿Y la tuya? {url}",
      shareTextPast: "El {date} mi voz se parecía a {names} (rango cómodo {range}). Estimación orientativa, no un diagnóstico; aún no se ha medido cuántas veces coincide con un profesor de canto. ¿Y la tuya? {url}",
      shareTextRange: "Mi rango cómodo hoy: {range}. ¿Y el tuyo? {url}",
      shareTextRangePast: "Mi rango cómodo el {date}: {range}. ¿Y el tuyo? {url}",
      shareTextManual: "Mi tipo de voz: {names} (rango típico {range}). Lo elegí yo, sin medir. ¿Y la tuya? {url}",
      cardKicker: "Mi voz hoy se parece a",
      cardKickerPast: "Mi voz se parecía a",
      cardKickerRange: "Mi voz hoy",
      cardKickerRangePast: "Mi voz",
      cardKickerManual: "Mi tipo de voz",
      cardRange: "Rango cómodo: {range}",
      cardRangeManual: "Rango típico: {range}",
      cardDisclaimer: "Estimación orientativa · no es un diagnóstico · acierto aún sin medir",
      cardDisclaimerManual: "Sin medir · elegido por mí",
      cardCta: "¿Y tú? Descubre tu voz en 4 min",
      cardDev: "Voz en desarrollo",
      brand: "Arialto",
      fileName: "mi-voz",
      previewAlt: "Vista previa de la imagen para compartir",
      retake: "Repetir la prueba",
      how: "¿Cómo lo calculamos?",
      whyPlan: "¿Por qué estos ejercicios?",
      howBody: "Pesa sobre todo dónde cantas con comodidad: tu nota grave y aguda sostenidas y dónde se mueve tu canción. El cambio de registro cuenta solo si lo oímos al subir y al bajar. Tu voz hablada solo desempata. No usamos el «brillo» del sonido, porque cada teléfono lo cambia. Si lo que oímos no se parece lo bastante a ningún tipo, o sus partes apuntan a voces distintas, no damos nombre. Dónde se sitúa cada tipo parte de la literatura y puede ajustarse, como mucho tres semitonos, con lo que nos cuentan personas a quienes un profesor clasificó. Aún no hemos medido cuántas veces coincide con un profesor de canto. Hasta que 1000 personas hayan hecho esta prueba aquí, la comparación con otras pruebas usa el único reparto publicado que encontramos: 8867 pruebas de rango de la app de móvil Perfect Pitch (2026), hechas por quien quiso probarla, sin separar por sexo ni edad. Ningún estudio ha contado cuántas personas tienen cada tipo de voz. Desde entonces mostramos qué parte de las primeras pruebas hechas aquí dio cada tipo y cada rango: son de quienes eligieron hacerla, y el tipo es el que estima la prueba, no un profesor, así que no dice cuánta gente en general tiene tu voz.",
      ctTitle: "¿Y el contratenor?",
      ctBody: "El contratenor canta sobre todo con una técnica de falsete entrenada; no es un tipo que se pueda deducir de unos minutos de micrófono. Si cantas así, elígelo con tu profesor.",
      manualTitle: "Elige tu tipo de voz",
      manualLead: "Elige solo si un profesor te ha clasificado. Si no, la prueba es mejor guía.",
      typicalRange: "{low}–{high} aprox.",
      deniedTitle: "No podemos usar el micrófono",
      deniedBody: "El navegador no nos deja oírte. Permite el micrófono para esta página (el candado o el icono junto a la dirección) y vuelve a intentarlo.",
      busyBody: "El micrófono está ocupado por un ejercicio. Termínalo y vuelve a intentarlo.",
      missingTitle: "No encontramos un micrófono",
      missingBody: "Este dispositivo no tiene un micrófono que podamos usar. Conecta uno o elige otra entrada de audio en tu navegador y vuelve a intentarlo.",
      tryAgain: "Intentar de nuevo",
      pickByHand: "Elegir mi tipo a mano",
      lost: "Se cortó el micrófono. Toca Empezar para seguir.",
      teachK: "¿Ya te clasificó un profesor?",
      teachLead: "Si un profesor o director de coro te dijo tu tipo de voz, dinos cuál. Así la prueba aprende a leer voces como la tuya. Enviamos el tipo y las notas que midió esta prueba, nunca tu voz.",
      teachLeadBefore: "Antes de la prueba elegiste {name}. Si es lo que te dijo un profesor o director de coro, envíalo: así la prueba aprende a leer voces como la tuya. Enviamos el tipo y las notas que midió esta prueba, nunca tu voz.",
      teachType: "Tipo de voz",
      teachChoose: "Elige…",
      teachWho: "¿Quién lo dijo?",
      teachTeacher: "Un profesor o director de coro",
      teachSelf: "Lo decidí yo",
      teachSend: "Enviar",
      teachNeed: "Elige el tipo y quién lo dijo.",
      teachThanks: "Gracias. Cuenta junto con muchas otras respuestas; ninguna sola cambia la prueba."
    },
    en: {
      close: "Close",
      introTitle: "What's your voice type?",
      introLead: "Five short steps, about 4 minutes. We measure where your voice moves comfortably and tell you which classical voices it resembles. An honest estimate, not a diagnosis.",
      qAge: "Your age",
      ageU16: "Under 16",
      age1624: "16 to 24",
      age25: "25 or over",
      ageNone: "Prefer not to say",
      qTraining: "Have you studied singing?",
      trNone: "Never",
      trChoir: "Choir or a few lessons",
      trLessons: "Lessons for 2+ years",
      qToday: "Tick if it applies",
      changing: "My voice is changing (puberty or hormone treatment)",
      hoarse: "My voice is hoarse or tired today",
      noGender: "We don't ask whether you're a man or a woman: classical names describe where a voice moves, not who has it.",
      tipQuiet: "Find a quiet spot and hold the phone a hand's width from your mouth. Your voice never leaves this device.",
      begin: "Start the test",
      iKnow: "I already know my voice type",
      needAnswers: "Answer both questions to start.",
      restTitle: "Better another day",
      restBody: "With a hoarse or tired voice the test would measure the tiredness, not your voice. Rest and come back when it's well.",
      restCare: "If hoarseness lasts more than four weeks, see an ENT doctor or a speech-language therapist; sooner if singing hurts, breathing or swallowing is hard, or you use your voice for work.",
      gotIt: "Got it",
      back: "Back",
      stepOf: "Step {n} of {total}",
      start: "Start",
      listening: "Listening…",
      done: "Done",
      redo: "Redo",
      skip: "Skip",
      next: "Next",
      seeResult: "See my result",
      changed: "It changed!",
      changedAria: "Tap when you feel your voice change or break",
      tapsFelt: "You marked {n} change(s).",
      timeLeft: "{s} s left",
      micStarting: "Opening the microphone…",
      noteNow: "Now: {note}",
      silence: "Can't hear you yet. Move closer to the mic.",
      skipNeeded: "Without this step we can't estimate your voice.",
      paused: "The test paused when you left the page. Tap Start to go on.",
      speakTitle: "Speak in your everyday voice",
      speakBody: "Read this aloud, unhurried, without changing your voice:",
      speakText: "\"Today I want to get to know my voice. I listen to it, look after it and let it sound easy, without pushing.\"",
      speakDone: "You speak around {note}.",
      speakNone: "We didn't hear enough speech. Redo it or go on.",
      glideTitle: "A gentle siren",
      glideBody: "On an \"oo\" or a lip trill (brrr), glide slowly from low to high and back down, like a siren. If you feel your voice change or break, tap \"It changed!\". That's exactly what we're looking for.",
      glideDone: "We heard your register shift near {note}, going up and coming down.",
      glideOne: "We heard a shift one way only, so we won't use it. That's fine.",
      glideNone: "We heard no clear shift. That's normal: many voices cross it smoothly.",
      lowTitle: "Your comfortable low note",
      lowBody: "Slide down and stay on the lowest note that comes out clean, without rasp or squeezing. Hold it for a second.",
      lowDone: "Your comfortable low note: {note}.",
      lowNone: "We didn't hear a note held for a second. Redo it and stay still on the note.",
      highTitle: "Your comfortable high note",
      highBody: "Now go up and stay on the highest note that comes without forcing or shouting. If your voice turns lighter, that's fine. Hold it for a second.",
      highDone: "Your comfortable high note: {note}.",
      highNone: "We didn't hear a note held for a second. Redo it and hold it without forcing.",
      heldStalled: "Your device paused for a moment while you sang, so we missed part of the note. Redo it, and if it happens again, close other apps.",
      songTitle: "Sing \"Happy Birthday\"",
      songBody: "In whatever key comes naturally, without thinking about it. The first verse is enough.",
      songDone: "Your song moved around {note}.",
      songNone: "We didn't hear enough melody. Redo it or go on.",
      stepNoisy: "There was a lot of background sound (TV, voices or a fan), which can hide or shift your notes. If you can, redo it somewhere quieter.",
      resultNoisy: "Part of the test was recorded with a lot of background sound, which can hide or shift notes. Take this as a first estimate and retake the test somewhere quiet to confirm it.",
      insNoisy: "There was a lot of background sound, which may have hidden your notes.",
      resultKicker: "Your voice today resembles",
      resultKickerPast: "On {date} your voice resembled",
      provisional: "Provisional",
      alsoNear: "also close to {name}",
      manualKicker: "You chose",
      manualNote: "Not measured: your plan uses this voice's typical range. Take the test any time to fit it to you.",
      devBody: "Your voice is still developing: it's too early to name it. Today you sing comfortably between {low} and {high}; your plan is chosen from that range. Retake the test in a month.",
      devBodyPast: "Your voice was still developing: it was too early to name it. On {date} you sang comfortably between {low} and {high}; your plan is chosen from that range. Retake the test in a month.",
      unclearBody: "Today you sing comfortably between {low} and {high}, but what we heard as a whole (your held notes, your song, your register shift and your speaking voice) isn't close enough to any of the six classical types this test knows, or its parts point to different voices. That happens with very low or very high voices, and when the mic mishears a note (sometimes by an octave). So we give no name. Your plan is chosen from your range. Retake the test on another day, somewhere quiet; for a name you can rely on, a voice teacher can hear you in person.",
      unclearBodyPast: "On {date} you sang comfortably between {low} and {high}, but what we heard as a whole (your held notes, your song, your register shift and your speaking voice) wasn't close enough to any of the six classical types this test knows, or its parts pointed to different voices. That happens with very low or very high voices, and when the mic mishears a note (sometimes by an octave). So we give no name. Your plan is chosen from your range. Retake the test on another day, somewhere quiet; for a name you can rely on, a voice teacher can hear you in person.",
      dayPast: "Test from {date}",
      insTitle: "We need to hear a little more",
      insBody: "To estimate your voice we need a low and a high note each held for a second, at least half an octave apart. Retake the test somewhere quiet, closer to the mic.",
      factRange: "Comfortable range today",
      factRangePast: "Comfortable range that day",
      factTypical: "Usual range of this voice",
      factRangeVal: "{low} – {high} ({n} semitones)",
      factStanding: "Compared with other tests",
      standingAbove: "wider than at least {below}% of {tests} range tests from another phone app ({year})",
      standingLowest: "under an octave, like {share}% of {tests} range tests from another phone app ({year})",
      standingOwn: "wider than {below}% of {tests} first tests taken here",
      standingOwnLowest: "among the narrowest of {tests} first tests taken here",
      factShare: "Your type among other tests",
      shareVal: "{name} came first in {share}% of {tests} first tests taken here",
      shareValUnder: "{name} came first in under 1% of {tests} first tests taken here",
      factSong: "Your song",
      factShift: "Register shift",
      factShiftVal: "near {note}, going up and coming down",
      factShiftNone: "not heard clearly both ways",
      factFelt: "You felt it near",
      factSpeak: "Speaking",
      around: "around {note}",
      factZone: "Where your voice sits",
      zone: { low: "low", midLow: "low-middle", mid: "middle", midHigh: "upper-middle", high: "high" },
      honest: "<strong>Provisional estimate, not a diagnosis.</strong> How often this test agrees with a voice teacher has not been measured yet. Today your voice moves most comfortably between <strong>{low} and {high}</strong>{shift}. That pattern resembles voices classical teachers call <strong>{names}</strong>. {split}",
      honestPast: "<strong>Provisional estimate, not a diagnosis.</strong> How often this test agrees with a voice teacher has not been measured yet. On {date} your voice moved most comfortably between <strong>{low} and {high}</strong>{shift}. That pattern resembled voices classical teachers call <strong>{names}</strong>. {split}",
      honestAfter: "Range and register shift vary with practice, age, fatigue, time of day and hormonal changes. If the notes shown are an octave above or below what you sang, the mic got the octave wrong: retake the test. Your exercises are chosen from your measured range, not the label. Retake the test in 4 to 8 weeks.",
      honestShift: ", and its register shift shows up near <strong>{note}</strong>",
      honestShiftPast: ", and its register shift showed up near <strong>{note}</strong>",
      splitLow: "A phone mic and a few minutes can't tell those apart; a teacher usually needs months of lessons with a coordinated voice.",
      splitMedium: "We put {first} first because you take lessons, your register shift was heard going up and coming down, and a test on another day gave the same. Still, a phone mic is no substitute for a teacher, who usually needs months of lessons to decide.",
      care: "If hoarseness lasts more than four weeks, see an ENT doctor or a speech-language therapist; sooner if singing hurts, breathing or swallowing is hard, or you use your voice for work.",
      planK: "Your plan",
      planMeta: "{min} min · {n} exercises",
      octaveUp: "Exercises will sit one octave higher (+1). You can change it in each exercise.",
      octaveSame: "Exercises stay in their octave (0).",
      planAbove: "The plan's top note ({note}) is {n} semitone(s) above what you held comfortably: if it's hard, skip it.",
      planAboveOctave: "The plan's top note ({note}) is {n} semitones above what you held: more than an octave. If the mic heard you an octave low, retake the test; if not, skip any note that is a strain.",
      planStart: "Start my plan",
      speechPlanK: "For your speaking voice",
      speechPlanStart: "Try \"{name}\"",
      shareK: "Share your result",
      shareLead: "The image is made on your device. It carries your range and the names, never your voice.",
      shareLeadLabel: "The image is made on your device. It carries your range and, if you choose, the names; never your voice.",
      shareLeadRange: "The image is made on your device. It carries your range, never your voice.",
      shareLabel: "Include the voice names in the image",
      shareImage: "Share image",
      shareDownload: "Download image",
      shareCopy: "Copy text",
      shareCopied: "Text copied.",
      shareSaved: "Image downloaded. If it doesn't show up, press and hold the preview to save it.",
      shareShown: "Press and hold the image to save it.",
      shareFail: "This browser couldn't make the image. Use \"Copy text\".",
      shareCopyFail: "Couldn't copy. Select the text and copy it:",
      shareText: "My voice today resembles {names} (comfortable range {range}). A provisional estimate, not a diagnosis; how often it agrees with a voice teacher hasn't been measured yet. What about yours? {url}",
      shareTextPast: "On {date} my voice resembled {names} (comfortable range {range}). A provisional estimate, not a diagnosis; how often it agrees with a voice teacher hasn't been measured yet. What about yours? {url}",
      shareTextRange: "My comfortable range today: {range}. What's yours? {url}",
      shareTextRangePast: "My comfortable range on {date}: {range}. What's yours? {url}",
      shareTextManual: "My voice type: {names} (usual range {range}). My own choice, not measured. What's yours? {url}",
      cardKicker: "My voice today resembles",
      cardKickerPast: "My voice resembled",
      cardKickerRange: "My voice today",
      cardKickerRangePast: "My voice",
      cardKickerManual: "My voice type",
      cardRange: "Comfortable range: {range}",
      cardRangeManual: "Usual range: {range}",
      cardDisclaimer: "Provisional estimate · not a diagnosis · accuracy not yet measured",
      cardDisclaimerManual: "Not measured · my own choice",
      cardCta: "What about you? Find your voice in 4 min",
      cardDev: "Voice still developing",
      brand: "Arialto",
      fileName: "my-voice",
      previewAlt: "Preview of the image to share",
      retake: "Retake the test",
      how: "How do we work it out?",
      whyPlan: "Why these exercises?",
      howBody: "What weighs most is where you sing comfortably: your held low and high notes and where your song moves. The register shift counts only if heard going up and coming down. Your speaking voice only breaks ties. We don't use the sound's \"brightness\", because every phone changes it. If what we heard isn't close enough to any type, or its parts point to different voices, we give no name. Where each type sits starts from the literature and may be adjusted, by three semitones at most, from what people a teacher has placed tell us. How often it agrees with a voice teacher has not been measured yet. Until 1,000 people have taken this test here, the comparison with other tests uses the only published spread we found: 8,867 range tests from the Perfect Pitch phone app (2026), taken by people who chose to try it, with no split by sex or age. No study has counted how many people have each voice type. From then on, we show what share of the first tests taken here gave each type and each range: they come from people who chose to take it, and the type is the one this test estimates, not a teacher's, so it says nothing about how common your voice is in general.",
      ctTitle: "What about countertenor?",
      ctBody: "A countertenor sings mostly in a trained falsetto; it isn't a type a few minutes of mic can infer. If you sing that way, choose it with your teacher.",
      manualTitle: "Choose your voice type",
      manualLead: "Only choose if a teacher has classified you. Otherwise the test is a better guide.",
      typicalRange: "about {low}–{high}",
      deniedTitle: "We can't use the microphone",
      deniedBody: "The browser won't let us hear you. Allow the microphone for this page (the padlock or the icon by the address) and try again.",
      busyBody: "The microphone is busy with an exercise. Finish it and try again.",
      missingTitle: "No microphone found",
      missingBody: "This device has no microphone we can use. Connect one or choose another audio input in your browser, then try again.",
      tryAgain: "Try again",
      pickByHand: "Choose my type by hand",
      lost: "The microphone cut out. Tap Start to go on.",
      teachK: "Has a teacher placed your voice?",
      teachLead: "If a teacher or choir director told you your voice type, tell us which. It helps the test read voices like yours. We send the type and the notes this test measured, never your voice.",
      teachLeadBefore: "Before the test you picked {name}. If that's what a teacher or choir director told you, send it: it helps the test read voices like yours. We send the type and the notes this test measured, never your voice.",
      teachType: "Voice type",
      teachChoose: "Choose…",
      teachWho: "Who said so?",
      teachTeacher: "A teacher or choir director",
      teachSelf: "My own guess",
      teachSend: "Send",
      teachNeed: "Choose the type and who said so.",
      teachThanks: "Thanks. It counts together with many other answers; no single one changes the test."
    }
  };
  // The words the home button shares with the dialog (its titles for a voice still developing or with no clear type,
  // "or") live once, in js/voice-entry.js, which the page runs before this file.
  for (const l of ["es", "en"]) COPY[l] = Object.assign({}, global.VTVoiceEntry?.COPY?.[l], COPY[l]);

  /**
   * The steps. `need`: the result cannot be placed without it. `maxSec`: when
   * listening stops on its own. Each step also ends on its own once it has
   * what it came for (enough()), so nobody waits out a timer.
   */
  const STEPS = [
    { id: "speak", need: false, maxSec: 15 },
    { id: "glide", need: false, maxSec: 24, taps: true },
    { id: "low", need: true, maxSec: 15 },
    { id: "high", need: true, maxSec: 15 },
    { id: "song", need: false, maxSec: 25 }
  ];
  const TICK_MS = 100;

  /** Everything the open dialog knows. Frames are dropped on close. */
  const st = {
    screen: "closed",
    answers: { age: null, training: null, changing: false, hoarse: false },
    asked: false,
    step: 0,
    phase: "ready",
    frames: {},
    taps: [],
    t0: 0,
    lastVoice: 0,
    note: null,
    note2: "",
    mic: "off",
    micNote: "",
    result: null,
    plan: null,
    showLabel: true,
    // The result on screen was measured in this dialog just now (not a kept one, not a hand pick).
    fresh: false,
    // When Start began this take, and the type picked by hand before it, if any (the label's "before").
    testAt: 0,
    knownBefore: null,
    // The "has a teacher placed your voice?" question under a fresh result.
    teach: null,
    opener: null,
    saved: null,
    timer: 0,
    share: null
  };

  /* —— Language and text —— */

  function lang() {
    return String(doc.documentElement.lang || "es").toLowerCase().startsWith("en") ? "en" : "es";
  }

  function fill(text, vars) {
    return String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] != null ? String(vars[k]) : m));
  }

  function tx(key, vars) {
    const words = COPY[lang()];
    return fill(words[key] != null ? words[key] : COPY.es[key], vars);
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function VT() {
    return global.VTVoiceType;
  }

  /**
   * Counts: the finder was opened, a test was finished, a result was shared
   * and how. None of these says what the test heard or named, nor which kind
   * of result it was (a changing voice's says "under 16 or on hormones").
   * One event does carry what a take measured, and only when the person
   * presses Send on it: finder_label, the type a teacher gave them with the
   * take's five notes (sendTeach, docs/66 §17). What a first test named and
   * its span go apart, never as an event and never with the browser id
   * (sendCount, docs/66 §22). tests/node/promise-guards.test.mjs TRACKING_PLAN
   * holds the events.
   */
  function track(name, props) {
    try {
      global.VTAnalytics?.track?.(name, props || {});
    } catch {}
  }

  /**
   * How this visit reached the finder, for finder_open, finder_done and finder_share: "landing" when it came
   * through the finder's own page to share (voz/ or voice/, whose buttons add ?src=voz or ?src=voice), "app"
   * otherwise. Read once, at load: only those two values count, so nothing else in the address rides out on
   * the event. It says where the visit came from, nothing about the voice (docs/66 §18).
   */
  const VIA = (() => {
    try {
      const src = new URLSearchParams(global.location?.search || "").get("src");
      return src === "voz" || src === "voice" ? "landing" : "app";
    } catch {
      return "app";
    }
  })();

  function note(midi) {
    return VT().noteName(midi, lang());
  }

  /** "barítono o tenor" in a sentence; "Barítono o tenor" as a title; "" for a result with no names. */
  function namesText(names, title) {
    const words = (names || []).map((n) => VT().NAMES[lang()][n]);
    const low = words.map((w, i) => (i === 0 && title ? w : w.toLowerCase()));
    if (low.length < 3) return low.join(` ${tx("or")} `);
    return `${low.slice(0, -1).join(", ")} ${tx("or")} ${low[low.length - 1]}`;
  }

  /* —— What is kept —— */

  function history() {
    const list = global.VTStorage?.getVoiceType?.();
    return Array.isArray(list) ? list.map((r) => VT().sanitize(r)).filter(Boolean) : [];
  }

  function lastResult() {
    return history()[0] || null;
  }

  function lastLabelled() {
    return history().find((r) => r.status === "labelled") || null;
  }

  function keep(result) {
    if (!global.VTStorage?.setVoiceType || !["labelled", "manual", "developing", "unclear"].includes(result.status)) return;
    global.VTStorage.setVoiceType(VT().pushHistory(history(), Object.assign({}, result, { at: Date.now() })));
  }

  /* —— The way in, on home —— */

  /** The button in the hero is js/voice-entry.js's (core): drawn again with the result kept or the language. */
  function renderEntry() {
    global.VTVoiceEntry?.render?.();
  }

  /* —— What the worker has learned: the anchors (docs/66 §17) and the counts (§22) —— */

  const CALIBRATION_TIMEOUT_MS = 4000;
  let calibrationAsked = false;
  let sharesAsked = false;

  /** The worker's address, as js/region-gate.js finds it; "" when there is none. */
  function workerBase() {
    let base = String(global.VT_ANALYTICS_ENDPOINT || "").trim().replace(/\/v1\/events\/?$/, "");
    const cfg = global.VT_BILLING_CONFIG;
    if (!base) base = String((cfg && cfg.verification && cfg.verification.apiBaseUrl) || "").trim();
    base = base.replace(/\/+$/, "");
    return /^https:\/\//.test(base) ? base : "";
  }

  /** A browser nobody sits at asks nothing (as js/region-gate.js), unless a spec opts in. */
  function quietAutomation() {
    try {
      if (sessionStorage.getItem("vt_calib_e2e") === "1") return false;
      return !!global.navigator?.webdriver || sessionStorage.getItem("vt_e2e") === "1";
    } catch {
      return !!global.navigator?.webdriver;
    }
  }

  /**
   * Ask the worker one of its reads and hand a 2xx answer's body to `take`. A
   * GET with no id, no cookie and nothing of the voice; nothing happens when it
   * cannot say: no worker, a worker not yet redeployed (404), a slow network.
   */
  function askWorker(path, take) {
    const base = workerBase();
    if (!base || quietAutomation() || typeof global.fetch !== "function") return;
    const ctl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), CALIBRATION_TIMEOUT_MS) : 0;
    global
      .fetch(`${base}${path}`, { method: "GET", credentials: "omit", signal: ctl ? ctl.signal : undefined })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => body && take(body))
      .catch(() => {})
      .finally(() => clearTimeout(timer));
  }

  /**
   * Once a page, the anchors the worker has learned from people a teacher
   * placed. The literature's stay when it cannot say, or when js/voice-type.js
   * refuses the answer.
   */
  function loadCalibration() {
    if (calibrationAsked) return;
    calibrationAsked = true;
    askWorker("/v1/voice-type/calibration", (body) => VT().calibrate(body));
  }

  /**
   * Once a page, how often this site's first tests named each type and how
   * wide their ranges were. The reference tests stay for the range, and no
   * type's share shows, until the counts rest on 1,000 results; js/voice-type.js
   * refuses anything short of that or that does not add up.
   */
  function loadShares() {
    if (sharesAsked) return;
    sharesAsked = true;
    askWorker("/v1/voice-type/counts", (body) => {
      if (VT().shares(body)) refreshFacts();
    });
  }

  /**
   * The counts can answer after a kept result is already on screen: its facts
   * are drawn again in place, the only part they change. The list holds
   * nothing focusable, so focus stays where it was.
   */
  function refreshFacts() {
    const facts = $("#vtype .vtype-facts");
    if (st.screen === "result" && st.result && facts) facts.outerHTML = factsHtml(st.result);
  }

  /**
   * Add this test to the counts when it is the singer's first countable one
   * kept here and statistics leave (js/voice-type.js countOf): the type it
   * named first, or that it named none, and its span in semitones. Nothing
   * else goes: no browser id, day, time zone or note. Posted as the test ends,
   * no-cors like the statistics, so nothing waits on it and nothing retries it.
   */
  function sendCount(result, earlier) {
    const count = VT().countOf(result, earlier);
    const base = workerBase();
    if (!count || !base || quietAutomation() || !global.VTAnalytics?.remoteState?.()?.sending || typeof global.fetch !== "function") return;
    const body = { v: 1, type: count.type, span: count.span };
    // Where the law wants the visitor asked first, the worker keeps a count only with their yes in it.
    if (global.VTRegion?.consent?.() === "granted") body.consent = "granted";
    try {
      global
        .fetch(`${base}/v1/voice-type/counts`, {
          method: "POST",
          headers: { "content-type": "text/plain" },
          body: JSON.stringify(body),
          keepalive: true,
          mode: "no-cors",
          credentials: "omit"
        })
        .catch(() => {});
    } catch {}
  }

  /* —— The dialog —— */

  function dialog() {
    let modal = $("#vtype");
    if (modal) return modal;
    modal = doc.createElement("div");
    modal.id = "vtype";
    modal.className = "modal-overlay vtype-overlay";
    modal.hidden = true;
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "vtype-title");
    modal.innerHTML = `<div class="modal-card vtype-card" data-vt-screen="intro">
      <div class="vtype-top"><span class="vtype-steps" id="vtype-steps" aria-hidden="true"></span>
      <button type="button" class="btn btn-ghost vtype-close" data-vt="close">×</button></div>
      <div class="vtype-body" id="vtype-body"></div>
      <p class="sr-only" id="vtype-live" aria-live="polite"></p></div>`;
    doc.body.appendChild(modal);
    modal.addEventListener("click", onClick);
    // The teacher question's type, kept as it is chosen, so a redraw (a language switch) does not drop it.
    modal.addEventListener("change", (e) => {
      if (e.target.id !== "vtype-teach-type" || !st.teach) return;
      st.teach.type = e.target.value;
      teachSettled();
    });
    modal.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    });
    return modal;
  }

  function open(opener) {
    if (!VT()) return;
    const modal = dialog();
    track("finder_open", { via: VIA });
    loadCalibration();
    loadShares();
    st.opener = opener || doc.activeElement;
    st.asked = false;
    st.fresh = false;
    st.saved = lastResult();
    if (st.saved && st.screen === "closed") {
      st.result = st.saved;
      st.plan = VT().planFor(st.saved);
      show("result");
    } else {
      show("intro");
    }
    modal.hidden = false;
    // Opened from a shared link there is no opener: focus goes back to the home card's button.
    global.VTFocusTrap?.activate?.(modal, { initialFocus: "#vtype-title", returnFocus: st.opener || null, fallbackFocus: "#btn-voice-type" });
    // The trap starts on a tabbable control; a dialog opens on its heading, as a page change would.
    $("#vtype-title")?.focus();
  }

  function close() {
    const modal = $("#vtype");
    if (!modal || modal.hidden) return;
    stopListening();
    releaseMic();
    st.screen = "closed";
    st.frames = {};
    st.taps = [];
    // The answers are about one person on one day: the next to open the
    // dialog (another profile on a family device) starts with none.
    st.answers = { age: null, training: null, changing: false, hoarse: false };
    modal.hidden = true;
    global.VTFocusTrap?.release?.(modal);
    clearHash();
    renderEntry();
  }

  function clearHash() {
    if (!/^#(tipo-de-voz|voice-type)$/.test(global.location?.hash || "")) return;
    try {
      global.history.replaceState(global.history.state, "", global.location.pathname + global.location.search);
    } catch {
      /* a sandboxed frame */
    }
  }

  /** Draw a screen and move focus to its heading, as a page change would. */
  function show(screen) {
    st.screen = screen;
    const modal = dialog();
    const card = modal.querySelector(".vtype-card");
    card.dataset.vtScreen = screen;
    const body = $("#vtype-body");
    body.innerHTML = (SCREENS[screen] || SCREENS.intro)();
    $(".vtype-close", modal).setAttribute("aria-label", tx("close"));
    paintDots();
    const title = $("#vtype-title");
    if (title && !modal.hidden) title.focus({ preventScroll: false });
    if (screen === "result") prepareShare();
  }

  function paintDots() {
    const dots = $("#vtype-steps");
    if (!dots) return;
    const on = st.screen === "step";
    dots.hidden = !on;
    dots.innerHTML = on ? STEPS.map((s, i) => `<i class="${i < st.step ? "is-done" : i === st.step ? "is-now" : ""}"></i>`).join("") : "";
  }

  /* —— Screens —— */

  function choice(group, value, label) {
    const on = st.answers[group] === value;
    return `<button type="button" class="vtype-choice" data-vt="answer" data-group="${group}" data-value="${value}" aria-pressed="${on}">${esc(label)}</button>`;
  }

  function toggle(group, label) {
    const on = !!st.answers[group];
    return `<button type="button" class="vtype-toggle" data-vt="flag" data-group="${group}" aria-pressed="${on}"><span class="vtype-box" aria-hidden="true"></span>${esc(label)}</button>`;
  }

  function introScreen() {
    const missing = st.asked && (!st.answers.age || !st.answers.training);
    return `<h3 id="vtype-title" tabindex="-1">${esc(tx("introTitle"))}</h3>
      <p class="vtype-lead">${esc(tx("introLead"))}</p>
      <div class="vtype-q" role="group" aria-labelledby="vtype-q-age"><p class="vtype-q-k" id="vtype-q-age">${esc(tx("qAge"))}</p>
        <div class="vtype-choices">${choice("age", "u16", tx("ageU16"))}${choice("age", "16-24", tx("age1624"))}${choice("age", "25+", tx("age25"))}${choice("age", "none", tx("ageNone"))}</div></div>
      <div class="vtype-q" role="group" aria-labelledby="vtype-q-tr"><p class="vtype-q-k" id="vtype-q-tr">${esc(tx("qTraining"))}</p>
        <div class="vtype-choices">${choice("training", "none", tx("trNone"))}${choice("training", "choir", tx("trChoir"))}${choice("training", "lessons", tx("trLessons"))}</div></div>
      <div class="vtype-q" role="group" aria-labelledby="vtype-q-today"><p class="vtype-q-k" id="vtype-q-today">${esc(tx("qToday"))}</p>
        ${toggle("changing", tx("changing"))}${toggle("hoarse", tx("hoarse"))}</div>
      <p class="vtype-note">${esc(tx("noGender"))}</p>
      <p class="vtype-note">${esc(tx("tipQuiet"))}</p>
      <p class="vtype-error" id="vtype-need" ${missing ? "" : "hidden"}>${esc(tx("needAnswers"))}</p>
      <div class="vtype-actions"><button type="button" class="btn btn-primary" data-vt="begin" aria-describedby="vtype-need">${esc(tx("begin"))}</button>
        <button type="button" class="btn btn-ghost" data-vt="manual">${esc(tx("iKnow"))}</button></div>`;
  }

  function restScreen() {
    return `<h3 id="vtype-title" tabindex="-1">${esc(tx("restTitle"))}</h3>
      <p class="vtype-lead">${esc(tx("restBody"))}</p><p class="vtype-note">${esc(tx("restCare"))}</p>
      <div class="vtype-actions"><button type="button" class="btn btn-primary" data-vt="close">${esc(tx("gotIt"))}</button>
      <button type="button" class="btn btn-ghost" data-vt="intro">${esc(tx("back"))}</button></div>`;
  }

  function stepScreen() {
    const s = STEPS[st.step];
    const id = s.id;
    const extra = id === "speak" ? `<p class="vtype-read">${esc(tx("speakText"))}</p>` : "";
    return `<p class="vtype-k">${esc(tx("stepOf", { n: st.step + 1, total: STEPS.length }))}</p>
      <h3 id="vtype-title" tabindex="-1">${esc(tx(id + "Title"))}</h3>
      <p class="vtype-lead">${esc(tx(id + "Body"))}</p>${extra}
      <div class="vtype-live" data-vt-step="${id}" data-vt-phase="${st.phase}">
        <p class="vtype-now" id="vtype-now" aria-hidden="true">${esc(st.note || "—")}</p>
        <canvas class="vtype-trace" id="vtype-trace" width="600" height="120" aria-hidden="true"></canvas>
        <p class="vtype-status" id="vtype-status">${esc(statusLine())}</p>
      </div>
      <div class="vtype-actions" id="vtype-step-actions">${stepButtons(s)}</div>`;
  }

  function statusLine() {
    if (st.phase === "done") return doneLine();
    if (st.mic === "starting") return tx("micStarting");
    if (st.phase === "listening") return st.note ? tx("noteNow", { note: st.note }) : tx("listening");
    return st.micNote || "";
  }

  function stepButtons(s) {
    const b = (act, label, cls) => `<button type="button" class="btn ${cls || "btn-ghost"}" data-vt="${act}">${esc(label)}</button>`;
    if (st.phase === "listening") {
      const tap = s.taps ? `<button type="button" class="btn vtype-tap" data-vt="tap" aria-label="${esc(tx("changedAria"))}">${esc(tx("changed"))}</button>` : "";
      return `${tap}${b("done", tx("done"), "btn-primary")}${b("redo", tx("redo"))}`;
    }
    if (st.phase === "done") {
      const last = st.step === STEPS.length - 1;
      const next = (cls) => b("next", last ? tx("seeResult") : tx("next"), cls);
      // Over a noisy room, or when the line asks for the note again, the redo comes first; going on stays one press away.
      return redoFirst(s.id) ? `${b("redo", tx("redo"), "btn-primary")}${next()}` : `${next("btn-primary")}${b("redo", tx("redo"))}`;
    }
    const skipNote = s.need ? `<p class="vtype-note">${esc(tx("skipNeeded"))}</p>` : "";
    // While the mic opens, Start would open it a second time and cancel the
    // first: it stays in place, focusable, and does nothing (listen()).
    const start = b("listen", tx("start"), "btn-primary").replace("<button ", st.mic === "starting" ? '<button aria-disabled="true" ' : "<button ");
    return `${start}${b("skip", tx("skip"))}${skipNote}`;
  }

  /** What the finished step heard, in a sentence, and a second when the room drowned the voice. */
  function doneLine() {
    const id = STEPS[st.step].id;
    const heard = heardLine(id);
    return stepNoisy(id) ? `${heard} ${tx("stepNoisy")}` : heard;
  }

  function heardLine(id) {
    const m = stepMeasure(id);
    if (id === "glide") return glideLine(m);
    if (m == null) return tx(noneKey(id));
    return tx(id + "Done", { note: note(m) });
  }

  /**
   * The line for a step that measured nothing. A held note the page stalled
   * on (VT().stalledVoice) says the device paused: the singer may have held it
   * well, and a line that tells them to hold it better asks for effort the
   * take never lacked. A finder module from before the stall rule (a stale
   * cache) has no stalledVoice, and the step keeps its plain line.
   */
  function noneKey(id) {
    return isHeld(id) && VT().stalledVoice?.(st.frames[id] || []) ? "heldStalled" : id + "None";
  }

  function isHeld(id) {
    return id === "low" || id === "high";
  }

  /** Whether Repeat comes first: over a noisy room, or a held note not measured, whose line asks for it again. */
  function redoFirst(id) {
    return stepNoisy(id) || (isHeld(id) && stepMeasure(id) == null);
  }

  /** Whether the step's voice stood under VT().NOISY_DB over the room; unknown is never noisy. */
  function stepNoisy(id) {
    const T = VT();
    const f = st.frames[id] || [];
    const db = T.voiceOverRoom ? T.voiceOverRoom(f) : null;
    return Number.isFinite(db) && db < T.NOISY_DB;
  }

  function glideLine(shift) {
    const felt = st.taps.length ? ` ${tx("tapsFelt", { n: st.taps.length })}` : "";
    if (shift.consistent) return tx("glideDone", { note: note(shift.estimate) }) + felt;
    if (shift.events.length) return tx("glideOne") + felt;
    return tx("glideNone") + felt;
  }

  /** The step's answer as one note, for the big readout once it is done. */
  function resultNote(id) {
    const m = stepMeasure(id);
    if (id === "glide") return m.consistent ? note(m.estimate) : "";
    return m == null ? "" : note(m);
  }

  /** The one number a step is for, from its own frames. */
  function stepMeasure(id) {
    const f = st.frames[id] || [];
    const T = VT();
    if (id === "glide") return T.registerShift(f, st.taps);
    if (id === "low" || id === "high") return T.heldExtreme(f, id);
    const c = id === "speak" ? T.speakingPitch(f) : T.songCentre(f);
    return c ? c.p50 : null;
  }

  function manualScreen() {
    const T = VT();
    const rows = T.ORDER.map((id, i) => {
      const range = tx("typicalRange", { low: note(T.ANCHORS.low[i]), high: note(T.ANCHORS.high[i]) });
      return `<li><button type="button" class="vtype-pick" data-vt="pick" data-type="${id}"><strong>${esc(T.NAMES[lang()][id])}</strong><span>${esc(range)}</span></button></li>`;
    }).join("");
    return `<h3 id="vtype-title" tabindex="-1">${esc(tx("manualTitle"))}</h3>
      <p class="vtype-lead">${esc(tx("manualLead"))}</p><ul class="vtype-picks">${rows}</ul>
      <details class="vtype-more"><summary>${esc(tx("ctTitle"))}</summary><p>${esc(tx("ctBody"))}</p></details>
      <div class="vtype-actions"><button type="button" class="btn btn-ghost" data-vt="intro">${esc(tx("back"))}</button></div>`;
  }

  /**
   * Why the microphone could not be used, in words that point at the fix: a
   * refusal is fixed in the browser's permission, a missing device by plugging
   * one in or choosing another input. "Allow the microphone" to someone with
   * no microphone sends them to a setting that cannot help.
   */
  const MIC_NOTE_TEXT = {
    busy: ["deniedTitle", "busyBody"],
    missing: ["missingTitle", "missingBody"],
    denied: ["deniedTitle", "deniedBody"]
  };

  function deniedScreen() {
    const [title, body] = (MIC_NOTE_TEXT[st.micNote] || MIC_NOTE_TEXT.denied).map(tx);
    return `<h3 id="vtype-title" tabindex="-1">${esc(title)}</h3><p class="vtype-lead">${esc(body)}</p>
      <div class="vtype-actions"><button type="button" class="btn btn-primary" data-vt="retry">${esc(tx("tryAgain"))}</button>
      <button type="button" class="btn btn-ghost" data-vt="manual">${esc(tx("pickByHand"))}</button>
      <button type="button" class="btn btn-ghost" data-vt="close">${esc(tx("close"))}</button></div>`;
  }

  /* —— The result —— */

  /** The day a result was measured, and whether that is today. A result not yet kept is today's. */
  function measuredOn(r) {
    const at = r && Number.isFinite(r.at) ? new Date(r.at) : new Date();
    return { at, today: at.toDateString() === new Date().toDateString() };
  }

  function dateText(d) {
    return d.toLocaleDateString(lang() === "en" ? "en-GB" : "es-ES", { day: "numeric", month: "short", year: "numeric" });
  }

  /** The range's label: a hand-picked type's is the type's usual range, a measured one's says which day. */
  function rangeLabel(r) {
    if (r.status === "manual") return tx("factTypical");
    return measuredOn(r).today ? tx("factRange") : tx("factRangePast");
  }

  function resultKicker(r) {
    if (r.status === "manual") return tx("manualKicker");
    const when = measuredOn(r);
    return when.today ? tx("resultKicker") : tx("resultKickerPast", { date: dateText(when.at) });
  }

  /** A result with no name, from another day, says which day above its title. */
  function dayKicker(r) {
    const when = measuredOn(r);
    return when.today ? "" : `<p class="vtype-k">${esc(tx("dayPast", { date: dateText(when.at) }))}</p>`;
  }

  function resultHead(r) {
    if (r.status === "developing") return `${dayKicker(r)}<h3 id="vtype-title" tabindex="-1" class="vtype-name">${esc(tx("devTitle"))}</h3>`;
    if (r.status === "unclear") return `${dayKicker(r)}<h3 id="vtype-title" tabindex="-1" class="vtype-name">${esc(tx("unclearTitle"))}</h3>`;
    if (r.status === "insufficient") return `<h3 id="vtype-title" tabindex="-1">${esc(tx("insTitle"))}</h3>`;
    const kicker = resultKicker(r);
    const words = VT().NAMES[lang()];
    const first = words[r.candidates[0]];
    const rest = r.candidates.slice(1).map((n) => words[n].toLowerCase());
    let second = "";
    if (rest.length && r.confidence === "medium") second = tx("alsoNear", { name: rest.join(", ") });
    else if (rest.length) second = `${tx("or")} ${rest.join(` ${tx("or")} `)}`;
    const pill = r.status === "labelled" ? `<span class="vtype-pill">${esc(tx("provisional"))}</span>` : "";
    return `<p class="vtype-k">${esc(kicker)} ${pill}</p>
      <h3 id="vtype-title" tabindex="-1" class="vtype-name" data-vt-names="${esc(r.candidates.join(" "))}">${esc(first)}${second ? `<span class="vtype-name-alt">${esc(second)}</span>` : ""}</h3>`;
  }

  function fact(k, v) {
    return `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`;
  }

  function factsHtml(r) {
    const low = Math.round(r.band.low);
    const high = Math.round(r.band.high);
    const rows = [fact(rangeLabel(r), tx("factRangeVal", { low: note(low), high: note(high), n: high - low }))];
    if (r.status === "manual") return `<dl class="vtype-facts">${rows.join("")}</dl>`;
    const standing = standingText(VT().rangeStanding(r));
    if (standing) rows.push(fact(tx("factStanding"), standing));
    const share = shareText(VT().typeShare(r));
    if (share) rows.push(fact(tx("factShare"), share));
    if (r.sung) rows.push(fact(tx("factSong"), tx("around", { note: note(r.center) })));
    rows.push(fact(tx("factShift"), shiftText(r)));
    const felt = r.shift && r.shift.felt && r.shift.felt.length ? r.shift.felt : null;
    if (felt) rows.push(fact(tx("factFelt"), note(felt.reduce((a, b) => a + b, 0) / felt.length)));
    if (Number.isFinite(r.speak)) rows.push(fact(tx("factSpeak"), tx("around", { note: note(r.speak) })));
    rows.push(fact(tx("factZone"), COPY[lang()].zone[r.zone] || ""));
    return `<dl class="vtype-facts">${rows.join("")}</dl>`;
  }

  /**
   * The range against other tests, or "" when there is no fair comparison: the reference tests (docs/66 §19), or
   * this site's own first tests once the worker's counts rest on 1,000 (§22). Under 1 % narrower, own counts say
   * "among the narrowest" rather than "wider than 0 %".
   */
  function standingText(st) {
    if (!st) return "";
    const tests = st.tests.toLocaleString(lang() === "en" ? "en-GB" : "es-ES");
    if (st.own) return tx(st.below >= 1 ? "standingOwn" : "standingOwnLowest", { below: st.below, tests });
    return tx(st.below > 0 ? "standingAbove" : "standingLowest", { below: st.below, share: st.share, tests, year: st.year });
  }

  /**
   * How often this site's first tests named the same type first (docs/66 §22), or "" before the counts rest on
   * 1,000. Whole percents; under 1 % says so, and a share short of all of them never rounds up to 100 %.
   */
  function shareText(s) {
    if (!s) return "";
    const tests = s.tests.toLocaleString(lang() === "en" ? "en-GB" : "es-ES");
    const name = VT().NAMES[lang()][s.type];
    if (s.share < 1) return tx("shareValUnder", { name, tests });
    return tx("shareVal", { name, tests, share: Math.min(Math.round(s.share), s.share < 100 ? 99 : 100) });
  }

  function shiftText(r) {
    const at = VT().shiftNote(r);
    return at != null ? tx("factShiftVal", { note: note(at) }) : tx("factShiftNone");
  }

  /** The keyboard from C2 to C6 with the comfortable band lit (no colour alone: the band also has edges and notes). */
  function keyboardSvg(r) {
    const keys = VT().keyboard(r.band);
    const rect = (k) =>
      `<rect x="${(k.x * 100).toFixed(3)}" y="0" width="${(k.w * 100).toFixed(3)}" height="${k.black ? 25 : 40}" class="${[k.black ? "is-black" : "", k.lit ? "is-in" : ""].join(" ").trim()}" data-midi="${k.midi}"/>`;
    const labels = keys.filter((k) => !k.black && k.midi % 12 === 0).map((k) => `<span style="left:${((k.x + k.w / 2) * 100).toFixed(2)}%">${esc(note(k.midi))}</span>`);
    const label = `${rangeLabel(r)}: ${note(r.band.low)} – ${note(r.band.high)}`;
    return `<figure class="vtype-keyboard"><svg class="vtype-keys" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">${keys.map(rect).join("")}</svg>
      <div class="vtype-keys-labels" aria-hidden="true">${labels.join("")}</div></figure>`;
  }

  /**
   * The honest box, in the tense of the day it was measured. "Can't tell those apart" is the low-confidence
   * sentence; a medium result says why one name comes first instead.
   */
  function honestHtml(r) {
    if (r.status === "manual") return `<p class="vtype-honest">${esc(tx("manualNote"))}</p>`;
    const when = measuredOn(r);
    const past = when.today ? "" : "Past";
    const vars = { low: note(r.band.low), high: note(r.band.high), date: dateText(when.at) };
    if (r.status === "developing") return `<p class="vtype-honest">${esc(tx("devBody" + past, vars))}</p>`;
    if (r.status === "unclear") return `<p class="vtype-honest">${esc(tx("unclearBody" + past, vars))}</p><p class="vtype-note">${esc(tx("care"))}</p>`;
    const at = VT().shiftNote(r);
    const words = COPY[lang()];
    const shift = at != null ? fill(words["honestShift" + past], { note: esc(note(at)) }) : "";
    const first = VT().NAMES[lang()][r.candidates[0]].toLowerCase();
    const split = r.confidence === "medium" ? tx("splitMedium", { first }) : tx("splitLow");
    const body = fill(words["honest" + past], {
      low: esc(vars.low),
      high: esc(vars.high),
      date: esc(vars.date),
      shift,
      names: esc(namesText(r.candidates, false)),
      split: esc(split)
    });
    // Two paragraphs: what was heard and what it resembles, then what moves it and what to do.
    return `<div class="vtype-honest"><p>${body}</p><p>${esc(tx("honestAfter"))}</p></div><p class="vtype-note">${esc(tx("care"))}</p>`;
  }

  function planHtml(r) {
    const plan = st.plan;
    const set = plan && global.VTSets?.resolve?.(plan.id);
    if (!set) return "";
    const octave = plan.octave === 1 ? tx("octaveUp") : tx("octaveSame");
    const above = plan.above > 0 ? `<p class="vtype-note">${esc(tx(plan.above >= 12 ? "planAboveOctave" : "planAbove", { note: note(plan.top), n: plan.above }))}</p>` : "";
    const speech = global.VTSets.resolve("vt-narrative");
    const speechBox = speech && r.status !== "developing"
      ? `<div class="vtype-plan vtype-plan-speech"><p class="vtype-k">${esc(tx("speechPlanK"))}</p><p>${esc(speech.goal)}</p>
        <button type="button" class="btn btn-ghost" data-vt="startset" data-set-id="vt-narrative">${esc(tx("speechPlanStart", { name: speech.name }))}</button></div>`
      : "";
    return `<section class="vtype-plan" aria-labelledby="vtype-plan-name"><p class="vtype-k">${esc(tx("planK"))}</p>
      <h4 id="vtype-plan-name">${esc(set.name)}</h4><p class="vtype-plan-meta">${esc(tx("planMeta", { min: set.minutes, n: set.order.length }))}</p>
      <p>${esc(set.goal)}</p><p class="vtype-note">${esc(octave)}</p>${above}
      <details class="vtype-more"><summary>${esc(tx("whyPlan"))}</summary><p>${esc(set.why)}</p><p class="vtype-src">${esc(set.src)}</p></details>
      <button type="button" class="btn btn-primary" data-vt="startset" data-set-id="${esc(plan.id)}">${esc(tx("planStart"))} (${esc(set.minutes)} min)</button></section>${speechBox}`;
  }

  function shareHtml(r) {
    if (r.status === "insufficient") return "";
    const labelToggle = r.status !== "labelled" ? "" : `<button type="button" class="vtype-toggle" data-vt="label" aria-pressed="${st.showLabel}"><span class="vtype-box" aria-hidden="true"></span>${esc(tx("shareLabel"))}</button>`;
    return `<section class="vtype-share" aria-labelledby="vtype-share-k"><p class="vtype-k" id="vtype-share-k">${esc(tx("shareK"))}</p>
      <p class="vtype-note">${esc(tx(r.status === "labelled" ? "shareLeadLabel" : r.status === "manual" ? "shareLead" : "shareLeadRange"))}</p>${labelToggle}
      <div class="vtype-preview" id="vtype-preview"></div>
      <div class="vtype-actions"><button type="button" class="btn btn-ghost" data-vt="share">${esc(tx("shareImage"))}</button>
      <button type="button" class="btn btn-ghost" data-vt="download">${esc(tx("shareDownload"))}</button>
      <button type="button" class="btn btn-ghost" data-vt="copy">${esc(tx("shareCopy"))}</button></div>
      <p class="vtype-share-status" id="vtype-share-status" role="status"></p>
      <textarea class="vtype-share-text" id="vtype-share-text" rows="3" readonly hidden aria-label="${esc(tx("shareCopy"))}"></textarea></section>`;
  }

  /**
   * The caution a take heard over a noisy room carries, wherever it is shown again. A take too short to
   * estimate has no estimate to doubt, and its body already asks for a quiet room: it names the cause alone.
   */
  function noisyHtml(r) {
    if (!r.noisy) return "";
    return `<p class="vtype-note vtype-noisy" role="note">${esc(tx(r.status === "insufficient" ? "insNoisy" : "resultNoisy"))}</p>`;
  }

  function resultScreen() {
    const r = st.result;
    if (r.status === "insufficient") {
      return `${resultHead(r)}<p class="vtype-lead">${esc(tx("insBody"))}</p>${noisyHtml(r)}
        <div class="vtype-actions"><button type="button" class="btn btn-primary" data-vt="retake">${esc(tx("retake"))}</button>
        <button type="button" class="btn btn-ghost" data-vt="manual">${esc(tx("pickByHand"))}</button></div>`;
    }
    return `${resultHead(r)}${keyboardSvg(r)}${noisyHtml(r)}${factsHtml(r)}${honestHtml(r)}${planHtml(r)}${shareHtml(r)}${teachHtml(r)}
      <details class="vtype-more"><summary>${esc(tx("how"))}</summary><p>${esc(tx("howBody"))}</p></details>
      <details class="vtype-more"><summary>${esc(tx("ctTitle"))}</summary><p>${esc(tx("ctBody"))}</p></details>
      <div class="vtype-actions"><button type="button" class="btn btn-ghost" data-vt="retake">${esc(tx("retake"))}</button>
      <button type="button" class="btn btn-ghost" data-vt="close">${esc(tx("close"))}</button></div>`;
  }

  /* —— Has a teacher placed your voice? (docs/66 §17) —— */

  /** Results with a measured band to set the type against; a changing voice, a hand pick or too little heard never ask. */
  const TEACHABLE = ["labelled", "unclear"];
  /** Ages that may answer: under 16 never, and nor does anyone who would rather not say. */
  const TEACH_AGES = ["16-24", "25+"];

  /**
   * Whether the question shows: a result this dialog just measured over a quiet room, an adult whose voice is
   * not changing, statistics that leave. A noisy take never asks: its notes may have moved, and a teacher's
   * answer set against them would teach the calibration the room (docs/66 §20).
   */
  function canTeach(r) {
    if (!st.fresh || !st.teach || !TEACHABLE.includes(r.status) || r.noisy) return false;
    if (!TEACH_AGES.includes(st.answers.age) || st.answers.changing) return false;
    return !!global.VTAnalytics?.remoteState?.()?.sending;
  }

  function teachHtml(r) {
    if (!canTeach(r)) return "";
    const t = st.teach;
    const head = `<p class="vtype-k" id="vtype-teach-k">${esc(tx("teachK"))}</p>`;
    if (t.sent) return `<section class="vtype-teach" aria-labelledby="vtype-teach-k">${head}<p class="vtype-note" id="vtype-teach-done" tabindex="-1" role="status">${esc(tx("teachThanks"))}</p></section>`;
    const words = VT().NAMES[lang()];
    const options = VT().ORDER.map((id) => `<option value="${id}"${t.type === id ? " selected" : ""}>${esc(words[id])}</option>`).join("");
    const lead = t.known ? tx("teachLeadBefore", { name: words[t.known].toLowerCase() }) : tx("teachLead");
    const who = (v, label) => `<button type="button" class="vtype-choice" data-vt="teachsrc" data-value="${v}" aria-pressed="${t.who === v}">${esc(label)}</button>`;
    // The hidden field: off screen, out of the tab order and of the accessibility tree, so only a
    // script that fills every input it finds ever fills it (sendTeach).
    return `<section class="vtype-teach" aria-labelledby="vtype-teach-k">${head}<p class="vtype-note">${esc(lead)}</p>
      <label class="vtype-teach-type" for="vtype-teach-type">${esc(tx("teachType"))}</label>
      <select class="vtype-select" id="vtype-teach-type" aria-describedby="vtype-teach-need"><option value="">${esc(tx("teachChoose"))}</option>${options}</select>
      <div class="vtype-q" role="group" aria-labelledby="vtype-teach-who"><p class="vtype-q-k" id="vtype-teach-who">${esc(tx("teachWho"))}</p>
        <div class="vtype-choices">${who("teacher", tx("teachTeacher"))}${who("self", tx("teachSelf"))}</div></div>
      <div class="vtype-hp" aria-hidden="true"><label>Website <input type="text" id="vtype-hp" name="website" tabindex="-1" autocomplete="off"></label></div>
      <p class="vtype-error" id="vtype-teach-need" ${t.error ? "" : "hidden"}>${esc(tx("teachNeed"))}</p>
      <div class="vtype-actions"><button type="button" class="btn btn-ghost" data-vt="teach" aria-describedby="vtype-teach-need">${esc(tx("teachSend"))}</button></div></section>`;
  }

  /** A note to half a semitone: the worker needs no more, and the take is not sent finer than that. */
  function halfNote(v) {
    return Number.isFinite(v) ? Math.round(v * 2) / 2 : undefined;
  }

  function pickTeachSource(btn) {
    st.teach.who = btn.dataset.value;
    doc.querySelectorAll('#vtype [data-vt="teachsrc"]').forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === st.teach.who)));
    teachSettled();
  }

  /** Once both answers are chosen, the line that said what was missing goes (it is no longer true). */
  function teachSettled() {
    const t = st.teach;
    if (!t.error || !VT().ORDER.includes(t.type) || !t.who) return;
    t.error = false;
    $("#vtype-teach-need")?.setAttribute("hidden", "");
  }

  /**
   * Send the type, who gave it and what this take measured, once, when the
   * person presses Send. "before" when it is the type they picked by hand
   * before the test, unchanged; "after" otherwise, since they had seen the
   * result. The worker weighs and checks each (src/voice-calibration.js).
   */
  function sendTeach() {
    const t = st.teach;
    const r = st.result;
    if (!t || t.sent || !r) return;
    t.type = $("#vtype-teach-type")?.value || "";
    if (!VT().ORDER.includes(t.type) || !t.who) return teachMissing();
    t.sent = true;
    const now = Date.now();
    // A filled hidden field is a script filling the form: it is thanked like anyone, and nothing is sent.
    if (!$("#vtype-hp")?.value) {
      track("finder_label", {
        type: t.type,
        src: t.who,
        when: t.known && t.type === t.known ? "before" : "after",
        low: halfNote(r.band.low),
        high: halfNote(r.band.high),
        center: r.sung ? halfNote(r.center) : undefined,
        speak: halfNote(r.speak),
        brk: halfNote(VT().shiftNote(r)),
        ms: now - st.testAt,
        pick: now - t.shown
      });
    }
    const section = $("#vtype .vtype-teach");
    if (section) section.outerHTML = teachHtml(r);
    $("#vtype-teach-done")?.focus();
  }

  /** Say what is missing and put focus on it. */
  function teachMissing() {
    st.teach.error = true;
    $("#vtype-teach-need")?.removeAttribute("hidden");
    const target = st.teach.type ? $('#vtype [data-vt="teachsrc"]') : $("#vtype-teach-type");
    target?.focus();
  }

  const SCREENS = { intro: introScreen, rest: restScreen, step: stepScreen, manual: manualScreen, denied: deniedScreen, result: resultScreen };

  /* —— Clicks —— */

  const ACTIONS = {
    close: () => close(),
    intro: () => show("intro"),
    answer: (btn) => {
      st.answers[btn.dataset.group] = btn.dataset.value;
      repaintChoices(btn.dataset.group);
    },
    flag: (btn) => {
      st.answers[btn.dataset.group] = !st.answers[btn.dataset.group];
      btn.setAttribute("aria-pressed", String(st.answers[btn.dataset.group]));
    },
    begin: () => begin(),
    manual: () => {
      stopListening();
      releaseMic();
      show("manual");
    },
    pick: (btn) => finishWith(VT().manual(btn.dataset.type), false),
    listen: () => listen(),
    done: () => endStep(),
    redo: () => redo(),
    skip: () => skip(),
    next: () => next(),
    tap: () => tap(),
    retry: () => {
      show("step");
      listen();
    },
    retake: () => retake(),
    startset: (btn) => startPlan(btn.dataset.setId),
    label: (btn) => {
      st.showLabel = !st.showLabel;
      btn.setAttribute("aria-pressed", String(st.showLabel));
      prepareShare();
    },
    teachsrc: (btn) => pickTeachSource(btn),
    teach: () => sendTeach(),
    share: () => doShare("share"),
    download: () => doShare("download"),
    copy: () => doShare("copy")
  };

  function onClick(e) {
    const modal = $("#vtype");
    if (e.target === modal) return close();
    const btn = e.target.closest && e.target.closest("[data-vt]");
    if (!btn || btn.disabled) return;
    const act = ACTIONS[btn.dataset.vt];
    if (act) act(btn);
  }

  function repaintChoices(group) {
    doc.querySelectorAll(`#vtype [data-group="${group}"]`).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === st.answers[group])));
    if (st.answers.age && st.answers.training) $("#vtype-need")?.setAttribute("hidden", "");
  }

  function begin() {
    st.asked = true;
    if (!st.answers.age || !st.answers.training) {
      $("#vtype-need")?.removeAttribute("hidden");
      const first = doc.querySelector(`#vtype [data-group="${st.answers.age ? "training" : "age"}"]`);
      first?.focus();
      return;
    }
    if (st.answers.hoarse) return show("rest");
    st.testAt = Date.now();
    const prev = lastResult();
    st.knownBefore = prev && prev.status === "manual" ? prev.candidates[0] : null;
    st.step = 0;
    st.phase = "ready";
    st.frames = {};
    st.taps = [];
    st.note = null;
    show("step");
    listen();
  }

  /* —— The microphone, borrowed from the app's engine —— */

  function engine() {
    return global.VTApp?.getState?.()?.practice || null;
  }

  function micBusy(eng) {
    const s = global.VTApp?.getState?.() || {};
    return !!(s.practiceLive || s.practiceStarting || (st.mic === "off" && (eng.running || eng.starting)));
  }

  /**
   * Each start of the mic gets a number; releasing the mic moves it on. A
   * start that settles after it was released, or after a newer start, is
   * stale and does nothing: it once called the newer start's mic refused.
   */
  let micGen = 0;

  /** Called inside the tap: audio is unlocked before anything awaits (iOS). */
  function startMic() {
    const eng = engine();
    if (!eng) return micFailed("denied");
    if (micBusy(eng)) return micFailed("busy");
    if (global.VTTour?.needsMicPrimer?.()) {
      // The primer is appended to the page once; a later finder sits above it unless it moves to the end.
      const primer = $("#mic-primer");
      if (primer && primer.parentNode === doc.body) doc.body.appendChild(primer);
      global.VTTour.showMicPrimer(() => listen(), { onDecline: () => micFailed("denied") });
      return;
    }
    const unlocked = global.VTPiano?.unlock?.() || Promise.resolve();
    st.mic = "starting";
    const gen = ++micGen;
    borrow(eng);
    Promise.resolve(unlocked)
      .catch(() => {})
      .then(() => eng.start({ record: false }))
      .then(() => {
        global.VTPiano?.resume?.()?.catch?.(() => {});
        if (gen !== micGen || st.mic !== "starting") return;
        st.mic = eng.running ? "on" : "off";
        if (st.mic === "on") beginListening();
        else micFailed(captureNote(eng));
      })
      .catch((err) => gen === micGen && micFailed(captureNote(eng, err)));
  }

  /**
   * The engine's capture error as a screen: no device ("NotFoundError", or
   * "OverconstrainedError" once even the loosest request matched nothing, as
   * js/app.js reads it) is "missing"; anything else stays "denied".
   */
  function captureNote(eng, err) {
    const name = (err && err.name) || (eng && eng.lastCaptureError && eng.lastCaptureError.name);
    return name === "NotFoundError" || name === "OverconstrainedError" ? "missing" : "denied";
  }

  /** The engine's own callbacks, put back when the finder gives the mic back. */
  const HANDLERS = ["onFrame", "onStatus", "onHoldLogged", "onRecordingReady"];
  const borrowed = { eng: null, saved: {} };

  /**
   * Borrow the engine: frames come here, and the last exercise's hold log and
   * recording callbacks are silenced, so a test note is never logged as a
   * practice hold (with its toast and record banner) or kept as a take.
   */
  function borrow(eng) {
    if (borrowed.eng) return;
    borrowed.eng = eng;
    HANDLERS.forEach((k) => (borrowed.saved[k] = eng[k]));
    eng.onHoldLogged = null;
    eng.onRecordingReady = null;
    eng.onFrame = onFrame;
    eng.onStatus = (s) => {
      if (typeof borrowed.saved.onStatus === "function") borrowed.saved.onStatus(s);
      if (["mic-muted", "mic-ended", "input-interrupted"].includes(s)) micLost();
    };
  }

  function releaseMic() {
    const eng = borrowed.eng;
    st.mic = "off";
    micGen += 1;
    if (!eng) return;
    try {
      eng.stop();
    } catch {
      /* already stopped */
    }
    HANDLERS.forEach((k) => (eng[k] = borrowed.saved[k]));
    borrowed.eng = null;
    borrowed.saved = {};
  }

  function micFailed(why) {
    stopListening();
    releaseMic();
    st.micNote = why;
    show("denied");
  }

  /** The mic cut out. A finished step keeps what it heard; Next opens the mic again. */
  function micLost() {
    if (st.screen !== "step") return;
    stopListening();
    releaseMic();
    if (st.phase === "done") return repaintStep();
    st.phase = "ready";
    st.micNote = tx("lost");
    show("step");
  }

  /* —— A step —— */

  function listen() {
    if (st.mic === "starting") return;
    st.micNote = "";
    if (st.mic !== "on") {
      startMic();
      if (st.screen === "step") repaintStep();
      return;
    }
    beginListening();
  }

  function beginListening() {
    const id = STEPS[st.step].id;
    st.frames[id] = [];
    if (id === "glide") st.taps = [];
    st.t0 = global.performance.now();
    st.lastVoice = 0;
    st.note = null;
    st.phase = "listening";
    clearInterval(st.timer);
    st.timer = setInterval(tick, TICK_MS);
    repaintStep();
  }

  function stopListening() {
    clearInterval(st.timer);
    st.timer = 0;
  }

  function onFrame(fr) {
    if (st.phase !== "listening" || !fr || fr.manualSound) return;
    const t = (global.performance.now() - st.t0) / 1000;
    const hz = Number.isFinite(fr.rawFreq) ? fr.rawFreq : null;
    const conf = Number.isFinite(fr.clarity) ? fr.clarity : hz ? 0.7 : 0;
    const id = STEPS[st.step].id;
    // The level goes with each frame for the room check (VT().voiceOverRoom), and stays on this device.
    const rms = Number.isFinite(fr.rms) ? fr.rms : null;
    (st.frames[id] = st.frames[id] || []).push({ t, hz, conf, rms });
    if (hz && conf >= 0.6) {
      st.lastVoice = t;
      st.note2 = note(VT().toMidi(hz));
    }
  }

  function elapsed() {
    return (global.performance.now() - st.t0) / 1000;
  }

  /** Each step ends on its own once it has what it came for. */
  function enough(id) {
    const t = elapsed();
    const quiet = t - st.lastVoice;
    const f = st.frames[id] || [];
    const T = VT();
    const voiced = () => T.voicedSeconds(T.voicedTrack(f));
    // The sentence holds about 3–4 s of voice; a second of quiet after it means it was read.
    if (id === "speak") return voiced() >= 3.5 && quiet > 1;
    if (id === "glide") return t > 8 && quiet > 1.2 && voiced() >= 4;
    if (id === "song") return voiced() >= 10 && quiet > 1.5;
    return quiet > 0.7 && st.lastVoice > 0 && T.heldExtreme(f, id) != null;
  }

  let lastCheck = 0;

  function tick() {
    if (st.phase !== "listening") return stopListening();
    const s = STEPS[st.step];
    st.note = st.lastVoice && elapsed() - st.lastVoice < 0.4 ? st.note2 : null;
    paintLive(s);
    const now = global.performance.now();
    if (now - lastCheck < 400) return;
    lastCheck = now;
    if (elapsed() >= s.maxSec || enough(s.id)) endStep();
  }

  function paintLive(s) {
    const now = $("#vtype-now");
    if (now) now.textContent = st.note || "—";
    const status = $("#vtype-status");
    const left = Math.max(0, Math.ceil(s.maxSec - elapsed()));
    const line = st.note ? tx("noteNow", { note: st.note }) : elapsed() > 3 && !st.lastVoice ? tx("silence") : tx("listening");
    if (status) status.textContent = `${line} · ${tx("timeLeft", { s: left })}`;
    drawTrace();
  }

  /** The last eight seconds of pitch, C2 to C6, octaves ruled. */
  function drawTrace() {
    const cv = $("#vtype-trace");
    const g = cv && cv.getContext && cv.getContext("2d");
    if (!g) return;
    const W = cv.width;
    const H = cv.height;
    g.clearRect(0, 0, W, H);
    const y = (m) => H - ((m - 36) / 48) * H;
    g.strokeStyle = "rgba(197,210,228,0.18)";
    [48, 60, 72].forEach((m) => {
      g.beginPath();
      g.moveTo(0, y(m));
      g.lineTo(W, y(m));
      g.stroke();
    });
    const f = st.frames[STEPS[st.step].id] || [];
    const t1 = elapsed();
    g.fillStyle = "#9b8ff5";
    for (let i = Math.max(0, f.length - 600); i < f.length; i += 1) {
      const p = f[i];
      if (!p.hz || p.conf < 0.6 || t1 - p.t > 8) continue;
      g.fillRect(W - ((t1 - p.t) / 8) * W, y(VT().toMidi(p.hz)) - 1.5, 3, 3);
    }
  }

  /**
   * Redraw the step's status and buttons. The pressed button is replaced, so
   * focus goes to the button now in its place; left on the body, Escape no
   * longer reached the dialog and a screen reader lost its place.
   */
  function repaintStep() {
    const box = $("#vtype-body .vtype-live");
    if (!box) return;
    box.dataset.vtPhase = st.phase;
    const status = $("#vtype-status");
    if (status) status.textContent = statusLine();
    const actions = $("#vtype-step-actions");
    if (!actions) return;
    const active = doc.activeElement;
    const hadFocus = actions.contains(active) || !active || active === doc.body;
    actions.innerHTML = stepButtons(STEPS[st.step]);
    if (hadFocus) actions.querySelector("button")?.focus();
  }

  function endStep() {
    if (st.phase !== "listening") return;
    stopListening();
    st.phase = "done";
    st.note = null;
    repaintStep();
    const big = $("#vtype-now");
    if (big) big.textContent = resultNote(STEPS[st.step].id) || "—";
    const line = doneLine();
    const live = $("#vtype-live");
    if (live) live.textContent = line;
    $(`#vtype-step-actions [data-vt='${redoFirst(STEPS[st.step].id) ? "redo" : "next"}']`)?.focus();
  }

  function redo() {
    stopListening();
    st.phase = "ready";
    listen();
  }

  function skip() {
    stopListening();
    st.frames[STEPS[st.step].id] = [];
    next();
  }

  function next() {
    stopListening();
    if (st.step >= STEPS.length - 1) return finish();
    st.step += 1;
    st.phase = "ready";
    st.note = null;
    show("step");
    if (st.mic === "on") beginListening();
  }

  /** Nothing is announced while the singer sings: a screen reader would talk over them, into the mic. */
  function tap() {
    if (st.phase !== "listening" || STEPS[st.step].id !== "glide") return;
    st.taps.push(elapsed());
  }

  /* —— Finishing —— */

  function finish() {
    stopListening();
    releaseMic();
    const T = VT();
    const m = T.measure({
      speak: st.frames.speak,
      glide: { frames: st.frames.glide || [], taps: st.taps },
      low: st.frames.low,
      high: st.frames.high,
      song: st.frames.song
    });
    const result = T.classify(st.answers, m, lastLabelled(), Date.now());
    st.frames = {};
    track("finder_done", { via: VIA });
    // Before finishWith keeps the result, so the results it is set against are the earlier ones.
    sendCount(result, history());
    finishWith(result, true);
  }

  /** Show a result: `fresh` when this dialog just measured it, which is the only kind the teacher question follows. */
  function finishWith(result, fresh) {
    if (!result) return;
    st.result = result;
    st.fresh = !!fresh;
    st.teach = fresh ? { known: st.knownBefore, type: st.knownBefore, who: null, shown: Date.now(), sent: false, error: false } : null;
    st.plan = VT().planFor(result);
    keep(result);
    show("result");
  }

  function retake() {
    stopListening();
    releaseMic();
    st.result = null;
    st.fresh = false;
    st.teach = null;
    st.step = 0;
    st.phase = "ready";
    show("intro");
  }

  /** Close, set the exercises' octave for the plan, and run it as a set. */
  function startPlan(id) {
    const plan = id === "vt-narrative" ? { id, octave: null } : st.plan;
    if (!plan || !global.VTSets?.resolve?.(plan.id)) return;
    close();
    const current = global.VTApp?.getOctaveShift?.();
    if (plan.octave != null && current !== plan.octave) global.VTApplyOctaveShift?.(plan.octave, { source: "voiceType" });
    global.VTSets.start(plan.id);
  }

  /* —— Sharing (js/voice-share.js draws and sends; nothing of the voice goes) —— */

  /**
   * The finder's own page in the singer's language (voz/ or voice/, next to the app): a link to the app itself
   * shows the app's general preview in a chat, and this one shows the voice test's (docs/66 §18). Its button
   * opens the finder here, so a friend still lands on the test, one tap later.
   */
  function shareUrl() {
    const loc = global.location;
    return `${loc.origin}${loc.pathname.replace(/[^/]*$/, "")}${lang() === "en" ? "voice/" : "voz/"}`;
  }

  /** The local day (YYYY-MM-DD) for the file name: the day it was measured, where the singer is. */
  function localDay(d) {
    const two = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  }

  /**
   * The card's words. A hand-picked type is said as the singer's own choice
   * with the type's usual range, never as a measurement; a result from
   * another day carries that day and drops "today".
   */
  function cardWords(r, label, when) {
    if (r.status === "manual") return { kicker: tx("cardKickerManual"), range: "cardRangeManual", disclaimer: tx("cardDisclaimerManual") };
    const past = when.today ? "" : "Past";
    return { kicker: tx((label ? "cardKicker" : "cardKickerRange") + past), range: "cardRange", disclaimer: tx("cardDisclaimer") };
  }

  function shareSentence(r, label, vars, today) {
    if (r.status === "manual") return tx("shareTextManual", vars);
    const key = label ? "shareText" : "shareTextRange";
    return tx(today ? key : key + "Past", vars);
  }

  function shareCard() {
    const r = st.result;
    const label = r.status === "manual" || (st.showLabel && r.status === "labelled");
    const words = VT().NAMES[lang()];
    const range = `${note(r.band.low)}–${note(r.band.high)}`;
    const when = measuredOn(r);
    const date = dateText(when.at);
    const w = cardWords(r, label, when);
    const vars = { names: namesText(r.candidates, false), range, url: shareUrl(), date };
    return {
      kicker: w.kicker,
      title: label ? words[r.candidates[0]] : r.status === "developing" ? tx("cardDev") : range,
      alt: label && r.candidates.length > 1 ? `${tx("or")} ${r.candidates.slice(1).map((n) => words[n].toLowerCase()).join(` ${tx("or")} `)}` : "",
      pill: r.status === "labelled" && label ? tx("provisional") : "",
      band: { low: Math.round(r.band.low), high: Math.round(r.band.high) },
      range: tx(w.range, { range }),
      date,
      disclaimer: w.disclaimer,
      cta: tx("cardCta"),
      url: shareUrl().replace(/^https?:\/\//, ""),
      noteName: (m) => note(m),
      text: shareSentence(r, label, vars, when.today),
      brand: tx("brand"),
      file: `${tx("fileName")}-${localDay(when.at)}.png`
    };
  }

  /** Share and Download wait for the image of the card on screen: a tap before it is drawn sent none. */
  function shareReady(on) {
    doc.querySelectorAll("#vtype [data-vt='share'], #vtype [data-vt='download']").forEach((b) => (b.disabled = !on));
  }

  /** The card for the result on screen, drawn; the last result's card is dropped first, so it is never sent. */
  function prepareShare() {
    const S = global.VTVoiceShare;
    st.share = null;
    if (!S || !st.result || st.result.status === "insufficient") return;
    const card = shareCard();
    st.share = card;
    shareReady(false);
    S.prepare(card).then((blob) => {
      if (st.share !== card) return;
      S.preview($("#vtype-preview"), blob, tx("previewAlt"));
      shareReady(true);
    });
  }

  /** The outcomes that put the result somewhere: a share, a file, the clipboard. */
  const SENT = ["shared", "saved", "copied"];

  /** A second tap while the share sheet is open comes back "busy" from js/voice-share.js and says nothing. */
  function doShare(how) {
    const S = global.VTVoiceShare;
    if (!S || !st.share) return;
    const card = st.share;
    Promise.resolve(S.send(how, card))
      .catch(() => "failed")
      .then((outcome) => {
        if (SENT.includes(outcome)) track("finder_share", { how, via: VIA });
        sayShared(how, outcome, card);
      });
  }

  /** What became of a share. A copy that failed shows the sentence, selected, to copy by hand. */
  function sayShared(how, outcome, card) {
    const copyFailed = how === "copy" && outcome === "failed";
    const keys = { copied: "shareCopied", saved: "shareSaved", shown: "shareShown", failed: copyFailed ? "shareCopyFail" : "shareFail" };
    const status = $("#vtype-share-status");
    if (status) status.textContent = keys[outcome] ? tx(keys[outcome]) : "";
    const box = $("#vtype-share-text");
    if (!box) return;
    box.hidden = !copyFailed;
    if (!copyFailed) return;
    box.value = card.text;
    box.focus();
    box.select();
  }

  /* —— Wiring —— */

  /**
   * The page was hidden: the mic is given back at once, whatever the step is
   * doing. A step being sung starts again; a finished one keeps what it heard.
   */
  function onHidden() {
    if (doc.visibilityState !== "hidden" || st.screen !== "step") return;
    if (st.phase !== "listening" && st.mic === "off") return;
    stopListening();
    releaseMic();
    if (st.phase === "done") return repaintStep();
    st.phase = "ready";
    st.micNote = tx("paused");
    show("step");
  }

  function onLanguage() {
    const modal = $("#vtype");
    if (modal && !modal.hidden) show(st.screen);
  }

  /**
   * The press, the address (#tipo-de-voz), another tab and the way back home
   * are the button's (js/voice-entry.js, which opens this dialog once the
   * runtime it ships in has come). The dialog keeps the microphone, the
   * language and the way out.
   */
  function bind() {
    doc.addEventListener("visibilitychange", onHidden);
    if (global.MutationObserver) {
      new MutationObserver(onLanguage).observe(doc.documentElement, { attributes: true, attributeFilter: ["lang"] });
      const home = $("#view-home");
      // Leaving home closes the dialog.
      if (home) new MutationObserver(() => !home.classList.contains("active") && close()).observe(home, { attributes: true, attributeFilter: ["class"] });
    }
  }

  global.VTVoiceFinder = {
    open,
    close,
    state: () => ({ screen: st.screen, step: STEPS[st.step]?.id, phase: st.phase, mic: st.mic, result: st.result, plan: st.plan, answers: Object.assign({}, st.answers) }),
    /** The share card for the result on screen, as it would be drawn and sent (null when there is none to share). */
    shareCard: () => (st.result && st.result.status !== "insufficient" ? shareCard() : null),
    renderEntry,
    COPY,
    STEPS
  };

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", bind);
  else bind();
})(window);
