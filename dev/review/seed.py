"""Populate only the disposable UI-FIX.02 realm, through its running application."""
import io
import json
import os
import sys
import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

import psycopg
from PIL import Image, ImageDraw
from psycopg.rows import dict_row

from app.aggregation.worker import process
from app.communication.deadlines import sweep
from app.db.migrate import migrate
from host import BASE, NAMES, TOKEN, launch

ROLES = ["Сервис-менеджер", "Системный аналитик", "Стажёр отдела исследований", "Продуктовый дизайнер", "Редактор", "Инженер данных", "Руководитель клиентского сервиса", "Архитектор мобильных приложений и корпоративных интеграций", "Координатор проектов", "Дизайнер интерфейсов", "Специалист поддержки", "Аналитик качества", "Экономист", "Разработчик", "Исследователь"]
FIELDS = ["Сервис", "Аналитика", "Исследования", "Дизайн", "Редакция", "Разработка"]
TEAMS = ["Студия Мел", "Лаборатория Севера", "Ателье Формы", "Бюро Слои", "Мастерская Ритм"]
CITIES = ["Казань", "Пермь", "Тула", "Томск", "Самара"]
CASES = ["Навигация в базе знаний", "Анализ пути заявки", "Каталог районной библиотеки", "Экран смены оператора", "Редактура справочника", "Модель загрузки команды", "Поддержка без повторов", "Обзор доступности", "Система пиктограмм", "Расписание мастерской"]
SCOPES = ["Пилот", "Исследование", "Внедрение"]
SURNAME = ["Берестова", "Речной", "Мельникова", "Полевой", "Озёрная", "Ключевой"]

def call(path, method="GET", body=None, token=None):
    binary = isinstance(body, bytes)
    payload = body if binary else None if body is None else json.dumps(body).encode()
    headers = {"Content-Type": "image/png" if binary else "application/json"}
    if token: headers["Authorization"] = "Bearer " + token
    req = Request("http://backend:8000/api/v1" + path, data=payload, headers=headers, method=method)
    try:
        with urlopen(req, timeout=30) as resp:
            raw = resp.read()
    except HTTPError as exc:
        raise RuntimeError(f"{method} {path}: {exc.code} {exc.read().decode()}") from exc
    return json.loads(raw) if raw else None

class Person:
    def __init__(self, i):
        self.i = i
        self.token = call("/auth/telegram", "POST", {"init_data":launch(i)})["access_token"]

    def api(self, path, method="GET", body=None):
        return call(path, method, body, self.token)

    def publish(self, path, row, data):
        row = self.api(path+"?version="+str(row["revision"]), "PUT", data)
        return self.api(path+"/actions/publish?confirm=true&version="+str(row["revision"]), "POST")

def illustration(i, avatar=False):
    image = Image.new("RGB", (480,360), ["#e2e8de","#e4e6ee","#eee4db"][i%3])
    draw = ImageDraw.Draw(image)
    if avatar:
        draw.ellipse((185,60,295,170),fill="#647c73")
        draw.ellipse((112,185,368,440),fill="#47655a")
    else:
        draw.line((35,300,450,300),fill="#465b55",width=3)
        for j,h in enumerate([99,145,116,166,200,215]):
            x=42+j*65
            draw.rounded_rectangle((x,300-h+(i%3)*8,x+36,300),radius=6,fill=["#697c70","#42594f","#9caa98"][j%3])
    out=io.BytesIO()
    image.save(out,"PNG")
    return out.getvalue()

def subscription(db, uid):
    version=db.execute("INSERT INTO billing_versions(plan,price,terms,description,features) VALUES('plus',1,'Демонстрация','Только тестовая база','{}') RETURNING id").fetchone()[0]
    oid=db.execute("INSERT INTO billing_orders(owner_id,version_id,state) VALUES(%s,%s,'paid') RETURNING id",(uid,version)).fetchone()[0]
    db.execute("INSERT INTO billing_subscriptions(id,owner_id) VALUES(%s,%s)",(oid,uid))
    db.execute("INSERT INTO billing_payments(charge,order_id,amount,currency,paid_at,until_at,first_recurring,recurring) VALUES(%s,%s,1,'XTR',now(),now()+interval '29 days',true,true)",("review-period-"+str(uid),oid))

def resume(person, n):
    i=person.i
    row=person.api("/me/resumes","POST")
    path="/me/resumes/"+row["id"]
    if i%4==0: row=person.api(path+"/photo?version="+str(row["revision"]),"PUT",illustration(i,True))
    novice=i%7==2
    data=row["data"] | dict(first_name=NAMES[i],last_name=SURNAME[i%len(SURNAME)],position=ROLES[n%len(ROLES)],city=CITIES[i%5],formats=[["remote","hybrid","office"][i%3]],employment=["full"],skills=[FIELDS[n%6],"Анализ задач"],about="Помогаю командам делать рабочие процессы понятнее. Собираю обратную связь и проверяю изменения на практике.",no_experience=novice,salary=65000+n*5800,currency="RUB",salary_period="месяц",tax="net")
    if not novice: data["experience"]=[dict(company=TEAMS[n%5],role=ROLES[n%15],start="2021-02",current=True,duties="Исследование процессов и сопровождение команды.",results="Сократили время передачи задачи между сменами.")]
    return person.publish(path,row,data)

def work(person,n,cv):
    row=person.api("/me/portfolio/cases","POST")
    path="/me/portfolio/cases/"+row["id"]
    blocks=[dict(kind="text",text="Разобрали причины задержек по обращениям и провели интервью с командой. "*(1+n%4))]
    data=dict(title=CASES[n%10]+" · "+SCOPES[n//10],author=NAMES[person.i],direction=FIELDS[n%6],period="2026",role="Проведение исследования и проверка решения.",summary="Подготовили прототип и сравнили результат с исходным процессом.",work_state="finished",skills=["Исследование"])
    if n%3==0:
        asset=person.api(path+"/media?version="+str(row["revision"]),"POST",illustration(n))
        data["cover"]=asset["id"]
        blocks.append(dict(kind="image",asset=asset["id"],caption="Распределение обращений по сменам"))
    elif n%3==1:
        blocks.append(dict(kind="stage",title="Пилот",text="Проверка с двумя группами",blocks=[dict(kind="metric",title="Время ответа",value=str(12+n),unit="мин",note="После изменения процесса")]))
    data["blocks"]=blocks
    entry=person.publish(path,row,data)
    if n%3!=2:
        link="/me/resumes/"+cv["id"]+"/portfolio"
        links=person.api(link)
        person.api(link,"PUT",dict(version=links["version"],ids=[x["id"] for x in links["items"]]+[entry["id"]]))
    return entry

def team(person,n):
    kind="project" if n%2 else "organization"
    row=person.api("/me/teams","POST",{"kind":kind})
    data=dict(kind=kind,name=TEAMS[n],activity=FIELDS[n],brief="Команда развивает внутренние сервисы и инструменты для специалистов.",location=CITIES[n])
    if kind=="project": data.update(goal="Запустить пилот платформы",stage="development")
    path="/me/teams/"+row["id"]
    result=person.publish(path,row,data)
    person.api(path+"/active","PUT")
    return result

def offer(person,team_id,n):
    path="/me/teams/"+team_id+"/offers"
    kind="job" if n<30 else "project"
    row=person.api(path,"POST",{"kind":kind})
    data=dict(kind=kind,title=ROLES[n%15]+(" по внутренним сервисам" if 15<=n<30 else ""),direction=FIELDS[n%6],brief="Развитие рабочих инструментов и сопровождение команды.",employment="full" if kind=="job" else "project",work_format=["remote","office","hybrid"][n%3],location=CITIES[n%5],reply_time="Два рабочих дня",steps=[dict(name="Знакомство",purpose="Обсудить рабочие задачи",duration="30 минут",format="Видеозвонок")],assignment=dict(kind="none"))
    if n%4==1: data["assignment"]=dict(kind="paid",purpose="Проверить подход",duration="1 час",description="Разберите пример запроса",terms="Оплата после сдачи",amount="2500",currency="RUB")
    cash=dict(minimum=str(80000+3100*n),maximum=str(115000+4000*n),unit="месяц" if kind=="job" else "проект",currency="RUB")
    if kind=="job": data["salary"]=cash|dict(tax=["net","gross"][n%2],trial="same")
    else: data.update(deliverable="Прототип и отчёт о проверке",payments=[dict(kind="fixed",cash=cash)])
    return person.publish(path+"/"+row["id"],row,data)

def external():
    with tempfile.TemporaryDirectory() as folder, psycopg.connect(autocommit=True,row_factory=dict_row) as db:
        os.environ.update(AGGREGATION_FIXTURES="1",AGGREGATION_FIXTURE_DIR=folder)
        db.execute("""INSERT INTO vacancy_sources(code,name,kind,official_url,adapter,domains,terms_url,material_scope,permission,status,gap_seconds) VALUES('fixture-a','Биржа Сетка','json','https://jobs.example.org','fixture','{jobs.example.org}','https://jobs.example.org/terms','Демонстрационный импорт','confirmed','active',0)""")
        rows=[dict(id=str(n),title=ROLES[n%15]+(" · редакция" if n>=15 else ""),employer=TEAMS[n%5],location=CITIES[n%5],url="https://jobs.example.org/v/"+str(n),work_format=["remote","hybrid","office"][n%3],minimum=90000+n*2000,maximum=140000+n*2200,currency="RUB",unit="месяц",tax="gross",brief="Внешнее предложение из тестового источника.") for n in range(20)]
        Path(folder,"fixture-a.json").write_text(json.dumps({"pages":[rows]}))
        if not process(db,"fixture-a","full"): raise RuntimeError("Review import failed")

def populate(db):
    users=[Person(i) for i in range(len(NAMES))]
    subscription(db,BASE+1)
    cvs=[resume(person,i) for i,person in enumerate(users)]
    work(users[1],0,cvs[1])
    for n in range(1,30):
        i=0 if n in (1,2) else 1 if n in (3,4,5) else n%len(users)
        work(users[i],n,cvs[i])
    for n in (28,29): resume(users[1],n)
    teams=[team(users[i+3],i) for i in range(5)]
    offers=[offer(users[3+n%5],teams[n%5]["id"],n) for n in range(45)]
    external()
    for i in range(8):
        for mode in (["work","hire"] if i>=3 else ["work"]):
            users[i].api("/communication/capacity/"+mode,"PUT",dict(slots=48,paused=False))
    for n in range(20):
        idx=[0,1,2,8,9,10,11,12,13,14][n%10]
        person=users[idx]
        team_index=n%5
        employer=users[3+team_index]
        target=offers[n]
        invite=n%2==1
        actor=employer if invite else person
        actor.api("/interactions","POST",dict(direction="invitation" if invite else "application",team_id=teams[team_index]["id"],offer_id=target["id"],resume_id=cvs[idx]["id"],confirmed=True,request_id=str(uuid4()),offer_revision=target["revision"],resume_revision=person.api("/me/resumes/"+cvs[idx]["id"])["revision"],message="Предлагаю обсудить задачи команды и формат работы."))
    for n in range(22):
        team_index=n%5
        idx=[0,1,2,8,9,0,1,2,12,13,14][n%11]
        person,employer=users[idx],users[3+team_index]
        outgoing=n%3!=1
        sender,receiver=(person,employer) if outgoing else (employer,person)
        room=sender.api("/communication/rooms","POST",dict(mode="work" if outgoing else "hire",kind="offer" if outgoing else "resume",target=offers[20+n]["id"] if outgoing else cvs[idx]["id"],text="Удобно обсудить задачу команды?",key=str(uuid4())))
        path="/communication/rooms/"+room["id"]
        if n<10:
            receiver.api(path+"/actions","POST",dict(action="accept"))
            for k in range(22 if n==0 else 2):
                (receiver if k%2==0 else sender).api(path+"/messages","POST",dict(text=["Собрали примеры обращений и описание ситуации.","Посмотрю материалы до встречи.","В отчёте есть сравнение по неделям.","Давайте начнём с процесса приёма заявок."][k%4],key=str(uuid4())))
            if n==0:
                a=sender.api(path+"/agreements","POST",dict(title="Обсудить пилот",responsible="peer",due=(datetime.now(UTC)+timedelta(days=4)).isoformat()))
                receiver.api(path+"/agreements/"+a["id"],"POST",dict(action="confirm",revision=1))
        elif n==20: receiver.api(path+"/actions","POST",dict(action="answer",text="Спасибо, формат подходит."))
        elif n==21:
            receiver.api(path+"/actions","POST",dict(action="accept"))
            receiver.api(path+"/actions","POST",dict(action="close"))
        elif n==10:
            db.execute("UPDATE conversations SET due=now()-interval '2 hours' WHERE id=%s",(room["id"],))
    with psycopg.connect(autocommit=True,row_factory=dict_row) as clock: sweep(clock)
    for n in range(15):
        if n%2: users[3].api("/me/favorites/hire/resume/"+cvs[(n+6)%len(cvs)]["id"],"PUT")
        else: users[0].api("/me/favorites/work/offer/"+offers[n]["id"],"PUT")
    for i,mode in [(0,"work"),(1,"work"),(3,"hire"),(4,"hire")]:
        users[i].api("/me/searches","POST",dict(name="Подборка по направлению",mode=mode,filters={"q":"аналитик"}))

def inventory(db):
    queries = {
        "jobs": "SELECT count(*) FROM offers WHERE kind='job' AND status='published'",
        "external": "SELECT count(*) FROM external_vacancies",
        "projects": "SELECT count(*) FROM offers WHERE kind='project' AND status='published'",
        "resumes": "SELECT count(*) FROM resumes WHERE status='published'",
        "cases": "SELECT count(*) FROM portfolio_cases WHERE status='published'",
        "teams": "SELECT count(*) FROM teams WHERE status='published'",
        "chats": "SELECT count(*) FROM conversations WHERE state='active'",
        "requests": "SELECT count(*) FROM conversations WHERE state='pending'",
        "formal": "SELECT count(*) FROM interactions",
        "notifications": "SELECT count(*) FROM notifications",
        "favorites": "SELECT count(*) FROM favorites",
        "searches": "SELECT count(*) FROM saved_searches",
        "agreements": "SELECT count(*) FROM communication_agreements",
    }
    sizes={name:db.execute(sql).fetchone()[0] for name,sql in queries.items()}
    minima=dict(jobs=30,external=20,projects=15,resumes=30,cases=30,teams=5,chats=10,requests=8,formal=20,notifications=15,favorites=15,searches=4,agreements=1)
    if any(sizes[name]<minimum for name,minimum in minima.items()): raise RuntimeError(f"Incomplete dataset: {sizes}")
    return sizes

def main():
    if os.getenv("PGDATABASE")!="vnyatno_ui_review" or os.getenv("BOT_TOKEN")!=TOKEN or os.getenv("BILLING_ENV")!="emulator": raise RuntimeError("Isolated review database required")
    with psycopg.connect(autocommit=True) as db:
        if db.execute("SELECT current_database(),current_user").fetchone()!=("vnyatno_ui_review","reviewer"): raise RuntimeError("Wrong database identity")
        db.execute("SELECT pg_advisory_lock(660202)")
        marker=db.execute("SELECT ready FROM review_control.dataset WHERE version=1").fetchone()
        if "--report" in sys.argv:
            print(json.dumps(inventory(db))); return
        if marker and marker[0] and "--reset" not in sys.argv:
            print("Dataset already ready."); return
        if db.execute("SELECT EXISTS(SELECT 1 FROM participant_accounts WHERE telegram_id NOT BETWEEN %s AND %s)",(BASE,BASE+len(NAMES)-1)).fetchone()[0]:
            raise RuntimeError("Refusing to replace non-fixture accounts")
        if marker:
            with db.transaction():
                db.execute("UPDATE review_control.dataset SET ready=false")
                db.execute("DROP SCHEMA public CASCADE")
                db.execute("CREATE SCHEMA public")
            migrate()
        else:
            if db.execute("SELECT EXISTS(SELECT 1 FROM participant_accounts)").fetchone()[0]: raise RuntimeError("Existing unmarked data")
            db.execute("INSERT INTO review_control.dataset VALUES(1,false)")
        populate(db)
        print(inventory(db))
        db.execute("UPDATE review_control.dataset SET ready=true")
        print("Review dataset ready.")

if __name__=="__main__": main()
