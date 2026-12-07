# Mensajes de contacto cálido, con la oferta de fundador

**Para Pablo. Escrito el 7 de diciembre de 2026.** Mensajes listos para copiar
en WhatsApp (o Instagram) a personas que te conocen. Su objetivo es medir si la
oferta se vende antes de construir más, y saber qué canciones quiere cantar la
gente. Cada respuesta va a la hoja de seguimiento
([03-TRACKING-SHEET.md](03-TRACKING-SHEET.md)), contra una meta fijada antes
del primer mensaje.

Los bloques de texto de este archivo los revisa
`tests/node/offer-consistency.test.mjs`: solo pueden nombrar la garantía de
14 días de los términos y los precios de `js/billing-config.js` (el precio
de fundador, decidido el 7 de diciembre) y de `data/launch/offer.v1.json`,
tienen que preguntar por canciones, solo pueden nombrar S/ 14.90 en una
pregunta que diga que no es una oferta, y no pueden prometer un precio «de por vida», un
precio «antes» que nunca se cobró, un coach con IA ni un resultado. Si
cambias un mensaje, corre `node --test tests/node/offer-consistency.test.mjs`.

## Antes de enviar el primero

1. **Fusiona el PR que trae la meta** (`data/launch/outreach-bar.v1.json`)
   antes del primer mensaje. El informe se niega a leer una hoja cuyo primer
   envío es anterior a la meta, o cuya meta cambió en git después.
2. **Crea tu hoja privada** con las columnas de
   `data/launch/outreach-log.template.csv`. Usa un código por persona (A001,
   B001, C001), nunca nombres ni números: la lista de quién es quién la
   guardas tú, fuera del repositorio, que es público.
3. **No cobres nada.** Los términos dicen que hoy no hay nada a la venta. Un
   «sí, guárdame un lugar» es una reserva sin dinero; un adelanto por Yape
   antes de tener RUC es la pregunta 2 para el abogado
   ([05-COUNSEL-BRIEF.md](05-COUNSEL-BRIEF.md)).
4. **No pidas grabaciones** para el reto de 4 semanas hasta tener el
   formulario de consentimiento y la respuesta del abogado a la pregunta 6.
   Por ahora solo se pregunta si interesa.
5. **Un mensaje y, como mucho, un recordatorio** por persona. Quien dice que
   no, o no responde al recordatorio, no recibe más mensajes sobre esto.
6. **Rellena `{nombre}`, `{coro}` y `{enlace}`** antes de enviar. El enlace es
   la dirección pública de la app.

## A quién, y cuántos

| Segmento | Quiénes | Cuántos (meta) | Mensajes |
|---|---|---|---|
| A | Amigos y familia que cantan o quieren cantar | unos 60 | 1, luego 2 (y 2b si dice que no o tal vez) y 5 a quien responde |
| B | Integrantes de coros y cantantes aficionados | unos 40 | 3, luego 2 (y 2b) y 5 |
| C | Directores de coro y profesores de canto | unos 15 | 4, luego 6 o 7 |

La meta se juzga sobre los segmentos A y B (los primeros 100 mensajes
entregados, y luego 200). El segmento C da opiniones, recomendaciones y el
interés por la licencia de coros; no cuenta como «sí al precio».

## Los mensajes

### 1. Amigos y familia (A): primer mensaje

```text
¡Hola, {nombre}! Te escribo por algo en lo que estoy trabajando: Estudio Vocal, una página para practicar canto desde el celular. Eliges un ejercicio, cantas y ves en vivo si afinas. Todos los ejercicios son gratis y sin límite de minutos, y no hay que instalar nada.

Te quiero hacer una sola pregunta: ¿qué canción te gustaría poder cantar bien? La que sea, aunque sea para la ducha 🙂

Si quieres probarla: {enlace}
```

### 2. A quien responde (A y B): la oferta de fundador

```text
¡Gracias! Anoto «{canción}». Estoy juntando las canciones que más me piden para decidir qué preparar primero.

Una cosa más. Practicar es gratis y sin límite de minutos; Pro suma extras: un gráfico de tus últimos 28 días, un resumen escrito para tu profe y metas por semana. Cuando abra los pagos, las primeras 100 personas tendrán precio de fundador para Pro: S/ 19.90 al mes (o S/ 119.90 al año), y ese precio no te sube mientras mantengas tu suscripción; si algún día baja, pagas el más bajo. Si pagas y no te convence, me escribes dentro de los 14 días y te devuelvo todo, sin preguntas.

Hoy no se cobra nada. ¿Te guardo un lugar de fundador? Con un sí o un no me basta.
```

### 2b. A quien dijo que no o tal vez al 2 (A y B): la pregunta del precio

Una sola vez, y solo si respondió que no o tal vez; a quien dijo que sí no se
le pregunta. Es una pregunta para decidir el precio, no una rebaja: si la
persona dice que sí, se anota en `yes_at_lower_on` y no se le promete nada.

```text
Gracias por decírmelo, me ayuda mucho. Una pregunta honesta, solo para decidir el precio (no es una oferta): si Pro costara S/ 14.90 al mes, ¿cambiaría tu respuesta? Con un sí o un no me basta.
```

### 3. Coros y cantantes (B): primer mensaje

```text
¡Hola, {nombre}! Sé que cantas en {coro}. Estoy armando Estudio Vocal, una página para practicar desde el celular: calentamientos, afinación y respiración, y ves en vivo si afinas. Es gratis y sin límite de minutos, sin instalar nada.

¿Qué canción, o qué parte del repertorio, te gustaría tener más segura? Me sirve mucho saberlo.

Por si quieres probarla: {enlace}
```

### 4. Directores de coro y profes (C): primer mensaje

```text
¡Hola, {nombre}! Te escribo porque diriges {coro} y me interesa tu opinión de profesional. Hice Estudio Vocal, una página gratis para practicar canto desde el celular, con ejercicios de afinación y respiración que muestran en vivo si la persona afina.

¿Le echarías un vistazo de 10 minutos y me dices qué le cambiarías antes de recomendarla a tus cantantes? Y una pregunta: ¿qué canciones les cuestan más a tus coristas?

{enlace}
```

### 5. El reto de 4 semanas (A y B, solo a quien ya respondió)

```text
Otra idea, a ver qué te parece: un «Reto 4 semanas: tu canción». Un grupo de hasta 10 personas, una clase por videollamada cada semana con una profesora o un profesor de canto de Lima, y cada semana mandas dos grabaciones cortas de tu canción y recibes comentarios. Incluye 3 meses de Pro. Costaría S/ 249.

¿Te interesaría? Respóndeme sí, no o depende (y de qué depende).
```

### 6. Licencia para coros (C, a quien respondió al 4)

```text
¡Gracias por mirarla! Una idea que estoy evaluando: una licencia para coros, con Pro para hasta 30 integrantes durante un año, por S/ 590 en total. ¿Tu coro la usaría? ¿Quién lo decidiría y de qué presupuesto saldría? Hoy no vendo nada; solo quiero saber si tiene sentido.
```

### 7. Buscar profe para el reto (C, profesores de canto)

```text
¡Hola, {nombre}! Estoy armando un reto de 4 semanas para principiantes que quieren cantar una canción: una clase en grupo por videollamada a la semana, y comentarios a dos grabaciones cortas por persona cada semana, para un grupo de hasta 10. Calculo unas 13 horas por grupo y pagaría S/ 80 la hora. ¿Te interesaría, o conoces a alguien?
```

### 8. Recordatorio (una sola vez, de 5 a 7 días después, si no hubo respuesta)

```text
¡Hola, {nombre}! Por si se perdió mi mensaje: ¿qué canción te gustaría poder cantar bien? Si no es lo tuyo, no pasa nada y no te vuelvo a escribir sobre esto 🙂
```

## Respuestas honestas a las dudas más probables

Las dudas vienen de [docs/48](../48-CUSTOMER-RESEARCH-AND-MESSAGING.md)
(sección 6): si funciona, los anuncios, la privacidad del micrófono y la
vergüenza de que te escuchen. Anota cada una en la columna `objection`.

```text
¿Funciona? Te muestra en vivo, nota por nota, si estás afinando, y guarda cómo te fue en cada práctica. No reemplaza a una profe: es para practicar entre clases o para empezar.
```

```text
¿Graban mi voz? El micrófono se analiza en tu celular y tu voz no se envía a ningún servidor nuestro. Si grabas una toma, se queda en tu navegador.
```

```text
¿Tiene anuncios? Hoy no muestra anuncios mientras practicas. Si un día los hubiera, nunca serían durante un ejercicio.
```

```text
¿Y si canto mal? Por eso está pensada para practicar a solas, sin que nadie te escuche. Empieza por los ejercicios cortos de afinación.
```

## Cómo anotar cada respuesta

| Pasó esto | Columna de la hoja |
|---|---|
| Enviaste el mensaje 1, 3 o 4 | `sent_on` (fecha), `delivered` = yes (no si rebotó o el número no existe) |
| Respondió algo | `replied_on` |
| Nombró canciones | `songs`, separadas por `;` |
| Dijo que sí al lugar de fundador a S/ 19.90 | `yes_at_price_on` |
| Dijo que no o tal vez al 2, y que sí a S/ 14.90 en el 2b | `yes_at_lower_on` (y `objection` = price) |
| Dijo que no también a S/ 14.90, o pidió no recibir más | `declined_on` y, si dio una razón, `objection` |
| Respondió al reto de 4 semanas | `cohort_interest` = yes, no o maybe |
| Pagó (cuando haya pagos) | `paid_on` |

Un «tal vez» al lugar de fundador no es un sí: déjalo sin `yes_at_price_on` y
hazle la pregunta 2b. Un «tal vez» a S/ 14.90 tampoco es un sí.
Un sí entusiasta de alguien que no canta cuenta igual: la meta es baja
precisamente porque un sí sin dinero vale poco.

## Preguntas para una conversación (si alguien quiere hablar)

Preguntas por lo que la persona ya hizo, no por lo que haría: las respuestas
sobre el futuro son amables y casi siempre falsas (Fitzpatrick, *The Mom
Test*, 2013).

- ¿Cuándo fue la última vez que cantaste delante de alguien? ¿Cómo te fue?
- ¿Alguna vez pagaste clases de canto o una app? ¿Cuánto, y por qué lo
  dejaste?
- ¿Qué usas hoy para practicar, si usas algo?
- (Después de que la pruebe) ¿Qué fue lo primero que no entendiste?

No nombres la edad, la IA ni el precio antes de que la persona cuente su
experiencia (docs/48, sección 10).

## Qué no decir, y por qué

- **«De por vida» o «para siempre».** Los términos no lo prometen, y el 22 de
  noviembre se decidió no prometer el futuro en la copia (docs/41 y docs/48).
  Di «mientras mantengas tu suscripción».
- **«Antes S/ 29.90» o «25% de descuento».** Nunca se ha cobrado ningún
  precio, así que no hay un «antes» (pregunta 4 para el abogado).
- **S/ 14.90 como oferta.** Solo como la pregunta 2b, que dice «no es una
  oferta». Si la meta del precio
  ([03-TRACKING-SHEET.md](03-TRACKING-SHEET.md)) dice que S/ 14.90 gana, el
  precio de fundador cambia para todos, y nadie paga más que otro.
- **«Coach con IA».** La app no tiene uno.
- **«Aprende a cantar en 4 semanas» o «pierde el miedo».** No hay evidencia
  de que la app lo logre (docs/48, sección 5).
- **Una fecha de apertura.** Los pagos dependen de recuperar el backend y del
  RUC; no prometas un mes.
