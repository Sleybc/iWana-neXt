# Prueba primero (TDD)

Se usa cuando el plan pide TDD y en todo bugfix: ningún código productivo antes de una prueba que
falle **por la razón correcta**.

1. Escribe una prueba mínima de un comportamiento observable.
2. Ejecútala y lee la falla. Si pasa, o falla por un import o un mock, la prueba está mal.
3. Escribe el mínimo código que la hace pasar.
4. Ejecuta de nuevo, con las pruebas vecinas.
5. Refactoriza en verde.
6. Repite con el siguiente comportamiento, no con flexibilidad anticipada.

En un bugfix, la prueba reproduce el fallo reportado y se ve roja sin el arreglo.

**No hubo TDD si** la prueba se escribió después y pasó a la primera, si nadie vio la falla o si la
prueba se acomodó al código ya hecho.

## Mocks que engañan

- No afirmes sobre el mock: si la prueba pasa solo porque el mock existe, no prueba nada.
- Mockea lo lento o externo, no el método cuyo efecto necesita la prueba. Si no sabes qué efecto tiene, corre primero con el real.
- El doble de una respuesta lleva todos los campos del contrato, no solo los que usa la prueba. Tipa el fixture con el contrato de `@iwana/shared` para que el compilador lo exija.
- Nada de métodos en producción que solo usan las pruebas: van en un helper de prueba.
