# Rúbrica para docentes: calificar grabaciones de canto

**Versión 1.0.0** · 7 de diciembre de 2026 · Para las dos personas docentes de
canto que califican las grabaciones del piloto. Cómo se preparan los clips y
cómo se comparan sus calificaciones: [labelling-guide.md](labelling-guide.md).

Usted escuchará fragmentos cortos de personas adultas principiantes cantando
"Cumpleaños feliz" sin acompañamiento. Cada fragmento tiene un código al azar.
No sabrá quién canta, en qué día ni en qué grupo está: así debe ser. Califique
lo que oye, no lo que imagina de la persona.

## Antes de empezar cada sesión

1. Audífonos cerrados (los mismos todo el estudio), habitación silenciosa,
   volumen cómodo y fijo durante la sesión.
2. Escuche los **5 clips ancla** de calibración (vienen marcados con su
   calificación acordada). No los vuelva a calificar.
3. Sesiones de 30 minutos como máximo, con una pausa entre ellas.

## Cómo calificar cada clip

- Escúchelo entero una vez. Puede repetirlo **una** vez más. No más.
- Califique en el orden en que vienen. No vuelva atrás para cambiar un clip ya
  calificado.
- Califique sin hablar con la otra persona docente. Si tiene una duda sobre la
  rúbrica, anótela y siga; se resuelve al final para todos los clips por igual.

## 1. Afinación (de 1 a 5)

¿Qué tan cerca de las notas correctas de la melodía canta, en la tonalidad
que la persona eligió? Empezar en otra tonalidad **no** es un error; cambiar
de tonalidad a mitad de la canción **sí** lo es.

| Puntaje | Descripción | Referencia aproximada (no se mide, es una guía) |
| --- | --- | --- |
| 5 | Todas las notas centradas; ningún error audible. | Desvíos menores a un octavo de tono |
| 4 | Una o dos notas un poco altas o bajas; la melodía y la tonalidad se mantienen. | Algunas notas a un cuarto de tono |
| 3 | Varias notas desafinadas o un intervalo equivocado; la melodía se reconoce y la tonalidad se mantiene casi siempre. | Varias notas a medio tono |
| 2 | Errores frecuentes o la tonalidad se pierde; la melodía apenas se reconoce. | Notas equivocadas, deriva |
| 1 | La melodía no se reconoce, o se canta casi en una sola nota. | — |

## 2. Ritmo (de 1 a 5)

| Puntaje | Descripción |
| --- | --- |
| 5 | Pulso estable y duraciones correctas. |
| 4 | Pequeñas irregularidades que no cambian la canción. |
| 3 | Pulso inestable en algunos tramos o algunas duraciones equivocadas. |
| 2 | Pulso muy irregular; frases cortadas o alargadas. |
| 1 | No hay pulso reconocible. |

## 3. ¿Se puede calificar? (sí o no, y por qué)

Marque **no** y elija los motivos si el clip no permite una calificación justa:

- `ruido`: el ruido tapa la voz.
- `otra-voz`: se oye a otra persona (adulta o menor). **Si se oye a un niño o
  niña, márquelo siempre:** ese clip se borra.
- `saturado`: la voz se distorsiona por volumen.
- `incompleto`: falta más de la mitad de la canción.
- `otro`: explique en una frase.

Si marca **no**, deje afinación y ritmo en blanco.

## 4. Señales de esfuerzo vocal (sí, no, no sé)

Marque **sí** si oye ronquera marcada, voz quebrada repetida, tensión
evidente o tos. No es un diagnóstico; solo hace que una fonoaudióloga o
fonoaudiólogo revise el caso. Añada una frase de lo que oyó.

## Qué no hacer

- No adivinar el grupo o el día de un clip, ni anotar sospechas sobre ello.
- No usar afinadores, programas ni la aplicación al calificar: la idea es su
  oído experto, independiente de la aplicación.
- No compartir ni guardar los clips fuera de la carpeta del estudio, y
  borrarlos cuando termine (lo firmó en el acuerdo de confidencialidad).

## Hoja de respuestas

Un archivo CSV con una fila por clip:

```
clip_id,rater,afinacion,ritmo,calificable,motivos,esfuerzo,nota
K3F9,D1,4,5,si,,no,
Q8T2,D1,,,no,otra-voz,no,se oye una conversación al fondo
```
