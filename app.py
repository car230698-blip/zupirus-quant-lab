import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

import click
from flask import Flask, abort, jsonify, render_template, request
from engine import ROLES, analyze, observe

app = Flask(__name__)
LABELS = dict(watch='Đang theo dõi',review='Chờ rà soát',active='Đã kích hoạt',expired='Hết hạn',missed='Lỡ điểm vào',target='Đạt mục tiêu',invalid='Mất hiệu lực')


@contextmanager
def database():
    path = Path(os.getenv('ZUPIRUS_DB','instance/research.sqlite3'))
    path.parent.mkdir(parents=True,exist_ok=True)
    db = sqlite3.connect(path,timeout=10)
    try:
        db.execute('CREATE TABLE IF NOT EXISTS cases(id TEXT PRIMARY KEY, event TEXT, result TEXT)')
        db.execute('CREATE TABLE IF NOT EXISTS updates(id TEXT, stamp TEXT, state TEXT, price REAL, PRIMARY KEY(id,stamp))')
        with db:
            yield db
    finally:
        db.close()


def ingest(event):
    result = analyze(event)
    key = event['event_id']
    with database() as db:
        db.execute('INSERT INTO cases VALUES(?,?,?)',(key,json.dumps(event),json.dumps(result)))
        db.execute('INSERT INTO updates VALUES(?,?,?,?)',(key,result['time'],result['state'],result['last']))


@app.cli.command('ingest')
@click.argument('file',type=click.File())
def ingest_file(file):
    ingest(json.load(file))


@app.cli.command('tick')
@click.argument('key')
@click.argument('stamp')
@click.argument('close',type=float)
def tick(key,stamp,close):
    with database() as db:
        db.execute('BEGIN IMMEDIATE')
        row = db.execute('SELECT event,result FROM cases WHERE id=?',(key,)).fetchone()
        if row is None:
            raise click.ClickException('Không tìm thấy hồ sơ.')
        event, result = map(json.loads,row)
        latest = observe(event,result,stamp,close)
        db.execute('UPDATE cases SET result=? WHERE id=?',(json.dumps(latest),key))
        db.execute('INSERT INTO updates VALUES(?,?,?,?)',(key,stamp,latest['state'],close))


@app.cli.command('demo')
def seed():
    for file in sorted(Path(app.root_path,'examples').glob('*.json')):
        event = json.loads(file.read_text())
        try:
            ingest(event)
        except sqlite3.IntegrityError:
            pass


@app.get('/')
def index():
    with database() as db:
        cases = [(json.loads(e),json.loads(r)) for e,r in db.execute('SELECT event,result FROM cases ORDER BY rowid')]
        key = request.args.get('case')
        chosen = next(((e,r) for e,r in cases if e['event_id']==key),None) if key else next(iter(cases),None)
        if key and not chosen:
            abort(404)
        trail = db.execute('SELECT stamp,state,price FROM updates WHERE id=? ORDER BY rowid DESC LIMIT 50',(chosen[0]['event_id'],)).fetchall() if chosen else []
    return render_template('desk.html',cases=cases,chosen=chosen,trail=trail,roles=ROLES,labels=LABELS)


@app.get('/api/cases/<key>/latest')
def latest(key):
    with database() as db:
        row = db.execute('SELECT stamp,state,price FROM updates WHERE id=? ORDER BY rowid DESC LIMIT 1',(key,)).fetchone()
    if row is None:
        abort(404)
    stamp,state,value = row
    return jsonify(stamp=stamp,state=LABELS[state],price=value)
