# Oche Darts

Dart-Zähler für 501 und 301 im Handybrowser. Die Kamera erkennt jeden Pfeil, die App zählt, sagt an und wechselt den Spieler, sobald die Pfeile gezogen sind. Alles läuft auf dem Gerät, Kamerabilder verlassen es nicht.

Spielen: https://hjr-cmyk.github.io/oche-darts/

Statische Dateien, kein Build-Schritt. Die Kamera braucht HTTPS.

## Lizenzen
Der Code steht unter der AGPL-3.0 (`LICENSE.txt`). Das Scheiben-Netz `model/s_960.tflite` und das Prüffoto `model/check.jpg` stammen aus [InstaDarts](https://github.com/Instadarts/instadarts) (AGPL-3.0).
`model/newdart.tflite` und `model/numbers.tflite` sind selbst trainiert, mit Bildern aus [dartscribe](https://huggingface.co/datasets/geforcefan/dartscribe) (CC BY-SA 4.0).
`vendor/` enthält [LiteRT.js](https://www.npmjs.com/package/@litertjs/core) (Apache-2.0).
