# Locação AR

App para fazer a locação de pontos elétricos e hidrossanitários na obra.
Ele lê a planta em PDF, mostra as cotas de cada ponto na parede e, no celular Android, projeta os pontos na parede em realidade aumentada (Chrome + WebXR).

- **Usar no Windows:** abra `index.html` no Chrome ou Edge (funciona offline).
- **Usar no Android:** abra o link do GitHub Pages no Chrome. O AR precisa de https e do "Google Play Services para AR".

## Fluxo
1. Abrir PDF e calibrar a escala com uma cota conhecida.
2. Criar a parede: canto A (esquerdo) e canto B (direito), olhando de frente.
3. Marcar os pontos na planta (altura padrão por tipo, editável).
4. Conferir na aba Parede (cotas) ou 3D.
5. Exportar o projeto (.json), importar no celular e iniciar o AR tocando no pé da parede nos cantos A e B.

Precisão esperada do AR: 1 a 5 cm. Realinhe a cada parede e confira com trena.

## Desenvolvimento
`npm install` e `npm run build` geram o `index.html` único (com pdf.js e three.js embutidos) a partir de `src/`.
