"""Render a post-freeze Turkish OCR challenge. All identities are synthetic."""
import json
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

dest = Path(sys.argv[1])
dest.mkdir(exist_ok=True, parents=True)
docs, labels = [], []
forms = ['Kütüphane üyeliği', 'Atölye kaydı', 'Emanet teslimi', 'Spor salonu üyeliği']
names = ['Ceren Arı', 'İpek Aslan', 'Cenk Kara', 'Defne Akın', 'Efe Bozkurt',
         'Ömer Can Güneş', 'Ezgi Güzel', 'Selim Gök', 'Ayça Yalın', 'Nehir Öz']
fonts = ['Verdana', 'Georgia', 'Trebuchet MS']
for i in range(48):
    layout, row = divmod(i, 12)
    stem = f'PILOT_{i+1:03}'
    im = Image.new('RGB', (1440, 820), 'white')
    draw = ImageDraw.Draw(im)
    font = ImageFont.truetype('/System/Library/Fonts/Supplemental/' + fonts[i % 3] + '.ttf', 27)
    draw.rectangle((45, 48, 1395, 740), outline='#777777', width=2)
    entities = []
    lines = []
    def put(x, y, value, category=None):
        draw.text((x, y), value, fill='#151515', font=font)
        lines.append(value)
        a, b, c, d = draw.textbbox((x, y), value, font=font)
        assert c < 1395
        if category:
            entities.append(dict(entityIndex=len(entities), category=category, value=value,
                                 polys=[[[a,b],[c,b],[c,d],[a,d]]]))
        return c + 10
    put(85, 92, forms[layout] + '   /   Kayıt birimi')
    put(85, 163, 'İşlemin tamamlanması için başvuru formunu imzalayınız.')
    if row < 10:
        name = names[(row + layout) % len(names)]
        mail = f'uye{row+11}.kayit{layout+1}@test.example.org'
        x = put(85, 260, ['Ad Soyad:', 'Katılımcı Adı:', 'Alıcı:', 'Başvuran:'][layout])
        end = put(x, 260, name, 'PERSON')
        assert end < 790
        put(800, 260, ['Teslim Tarihi:', 'Kurs Kodu:', 'İade Tarihi:', 'Üyelik No:'][layout] + '  2106')
        x = put(85, 350, ['İletişim:', 'Mail:', 'E-posta:', 'Elektronik Posta:'][layout])
        put(x, 350, mail, 'EMAIL')
    else:
        put(85, 280, ['Mail: Başvuru için www.ornek.org', 'Duyurular için portal.example.org'][row - 10])
    put(85, 560, 'Belge teslim edildiğinde kayıt fişini saklayınız.')
    put(85, 660, 'Kurum içi eğitim örneği   /   ' + stem)
    im.save(dest / (stem+'.png'))
    info = dict(id=stem, imageFile=stem+'.png', imageWidth=im.width, imageHeight=im.height,
                docType=forms[layout], stratum='S1')
    docs.append(dict(**info, wordCount=len(' '.join(lines).split()),
                     pii=[dict(category=e['category'],value=e['value']) for e in entities]))
    labels.append(dict(**info, piiEntities=entities))
for key, items in [('corpus_ground_truth_full',docs),('gt_pii_boxes',labels)]:
    (dest/(key+'.json')).write_text(json.dumps(dict(documents=items), ensure_ascii=False),encoding='utf8')
