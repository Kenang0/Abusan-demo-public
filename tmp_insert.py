from pathlib import Path

path = Path('index.js')
text = path.read_text()
needle = 'const app = express();\n\n'
if needle not in text:
    raise SystemExit('needle not found')
text = text.replace(needle, "const app = express();\n\napp.set('trust proxy', 1);\n\n", 1)
path.write_text(text)
