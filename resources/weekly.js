define('weekly-timesheet/item', ['wrm/context-path'], function (contextPath) {
    function WeeklyTimesheet(API) {
        this.API = API;
    }

    WeeklyTimesheet.prototype.render = function (context, preferences = {}) {
        const API = this.API;
        const root = context.jquery ? context[0] : context;
        if (this.disposeReport) this.disposeReport();
        let disposed = false;
        root.innerHTML = `<div class="wt-top"><div class="wt-help">
<button type="button" class="wt-help-button" aria-label="Как формируется отчёт">?</button>
<div class="wt-help-text" role="tooltip" hidden>
<strong>Как формируется отчёт</strong>
<p><b>Кто.</b> Достаточно одного совпадения: указан логин, сотрудник входит в выбранную группу или имеет выбранную роль в проекте задачи. Исключённая группа имеет приоритет.</p>
<p><b>Какие задачи.</b> Учитываются списания за выбранный период. Если заданы проекты и сохранённый фильтр, задача должна входить в один из этих проектов и подходить под фильтр.</p>
<p><b>Пример.</b> Логин <code>ivanov</code>, группа <code>QA</code>, проект <code>DEV</code> и фильтр <code>123</code> покажут часы Иванова и участников QA по задачам DEV из фильтра 123.</p>
</div></div><details class="wt-settings"><summary>Настройки отчёта</summary>
<form class="wt-form">
<label>Заголовок <input name="title"></label>
<label>Количество периодов <input name="count" type="number" min="1" step="1" required></label>
<label>Период <select name="unit"><option value="week">Неделя</option><option value="month">Месяц</option></select></label>
<label>Первый день недели <select name="firstDay"></select></label>
<label>Логины сотрудников <input name="employee" placeholder="ivanov, petrova"></label>
<label>Группы Jira <input name="groups" placeholder="Названия через запятую"></label>
<label>Исключить группы <input name="excluded" placeholder="Названия через запятую"></label>
<label>Проекты <input name="projects" placeholder="Ключи через запятую"></label>
<label>Проектная роль <input name="role" placeholder="Название роли в выбранных проектах"></label>
<label>Сохранённый фильтр <input name="filter" placeholder="ID или название"></label>
<button>Сохранить</button></form></details></div>
<nav><button class="wt-prev" aria-label="Предыдущий период">←</button><button class="wt-today">Текущий период</button><button class="wt-next" aria-label="Следующий период">→</button></nav>
<p class="wt-status" role="status"></p><div class="wt-stage"><div class="wt-scroll"><table class="wt-report" aria-label="Списания по дням" hidden><thead></thead><tbody></tbody><tfoot></tfoot></table></div><div class="wt-loader" role="status"><span class="wt-loader-message"></span></div></div>`;
        const details = root.querySelector('details');
        const form = root.querySelector('form');
        const statusLine = root.querySelector('.wt-status');
        const table = root.querySelector('.wt-report');
        const help = root.querySelector('.wt-help');
        const helpButton = help.querySelector('button');
        const tooltip = help.querySelector('[role="tooltip"]');
        tooltip.id = 'wt-help-'+API.getGadgetId();
        helpButton.setAttribute('aria-describedby',tooltip.id);
        help.onmouseenter = helpButton.onfocus = () => { tooltip.hidden = false; };
        help.onmouseleave = helpButton.onblur = () => { tooltip.hidden = true; };
        helpButton.onclick = () => { tooltip.hidden = false; };
        helpButton.onkeydown = event => {
          if (event.key === 'Escape') tooltip.hidden = true;
        };
        const labels = ['Вс','Пн','Вт','Ср','Чт','Пт','Сб'];
        labels.forEach((text, i) => form.elements.firstDay.add(new Option(text, i)));
        const defaults = {title:'Списания за неделю', count:'1', unit:'week', firstDay:'1',
          employee:'', groups:'', excluded:'', projects:'', role:'', filter:''};
        const config = {};
        for (const [key, fallback] of Object.entries(defaults)) {
          config[key] = preferences[key] || fallback;
          form.elements[key].value = config[key];
        }
        details.hidden = !API.isEditable();
        details.open = API.isEditable() && (!preferences.isConfigured || this.editing);
        let resizeFrame;
        function requestResize() {
          if (disposed || resizeFrame) return;
          resizeFrame = window.requestAnimationFrame(() => {
            resizeFrame = null;
            if (!disposed && root.isConnected) API.resize();
          });
        }
        const viewport = root.querySelector('.wt-scroll');
        const stage = root.querySelector('.wt-stage');
        const loader = stage.querySelector('.wt-loader');
        const message = loader.querySelector('.wt-loader-message');
        function loading(text) {
          loader.hidden = false;
          message.textContent = text;
          viewport.setAttribute('aria-busy','true');
        }
        const observer = window.ResizeObserver && new ResizeObserver(requestResize);
        if (observer) {
          for (const element of [details, statusLine, viewport]) observer.observe(element);
        }
        details.ontoggle = requestResize;
        let offset = 0, generation = 0;
        const split = value => [...new Set(value.split(',').map(s => s.trim()).filter(Boolean))];
        function shifted(day, count) {
          const result = new Date(day);
          result.setDate(result.getDate() + count);
          return result;
        }
        function iso(day) {
          return [day.getFullYear(), String(day.getMonth()+1).padStart(2,'0'), String(day.getDate()).padStart(2,'0')].join('-');
        }
        async function api(path, params = {}, signal) {
          const url = new URL(contextPath() + '/rest/api/2/' + path, window.location.origin);
          const options = {credentials:'same-origin', headers:{Accept:'application/json'}, signal};
          const query = new URLSearchParams(params);
          if (path === 'search' && query.toString().length > 1500) {
            options.method = 'POST';
            options.headers['Content-Type'] = 'application/json';
            options.body = JSON.stringify({...params, fields:params.fields.split(',')});
          } else {
            url.search = query;
          }
          const response = await fetch(url,options);
          if (!response.ok) {
            const error = new Error('Jira вернула HTTP ' + response.status);
            error.status = response.status;
            throw error;
          }
          return response.json();
        }
        function suggestions(field, multiple, lookup) {
          const input = form.elements[field];
          const list = document.createElement('datalist');
          list.id = 'wt-'+API.getGadgetId()+'-'+field;
          input.setAttribute('list',list.id);
          form.append(list);
          let timer, revision = 0;
          function update() {
            const token = ++revision;
            clearTimeout(timer);
            timer = setTimeout(async () => {
              const parts = multiple ? input.value.split(',') : [input.value];
              const query = parts.pop().trim();
              const prefix = parts.length ? parts.join(',')+', ' : '';
              try {
                const choices = await lookup(query);
                if (token !== revision) return;
                list.replaceChildren(...choices.map(([value,label]) => new Option(label,prefix+value)));
              } catch {
                if (token === revision) list.replaceChildren();
              }
            },200);
          }
          input.addEventListener('focus',update);
          input.addEventListener('input',update);
        }
        if (API.isEditable()) {
          const groupChoices = async query => (await api('groups/picker',{query})).groups.map(g=>[g.name,g.name]);
          suggestions('groups',true,groupChoices);
          suggestions('excluded',true,groupChoices);
          suggestions('employee',true,async query => query ?
            (await api('user/picker',{query})).users.map(u=>[u.name,u.displayName]) : []);
          suggestions('filter',false,async () => (await api('filter/favourite')).map(f=>[String(f.id),f.name]));
          suggestions('projects',true,async () => (await api('project')).map(p=>[p.key,p.name]));
          suggestions('role',false,async () => {
            const first = split(form.elements.projects.value)[0];
            if (!first) return [];
            const roles = await api('project/'+encodeURIComponent(first)+'/role');
            return Object.keys(roles).map(name=>[name,name]);
          });
        }
        async function pages(path, params, field, id, signal, consume, onPage) {
          let index = 0;
          while (id === generation) {
            const page = await api(path, {...params, startAt:index, maxResults:100},signal);
            if (id !== generation) return;
            if (page.startAt !== index || !Array.isArray(page[field])) throw Error('Не удалось прочитать страницу Jira');
            if (onPage) onPage(index, page.total);
            for (const item of page[field]) {
              if (id !== generation) return;
              await consume(item);
            }
            index += page[field].length;
            if (index >= page.total) return;
            if (!page[field].length) throw Error('Неполный ответ Jira');
          }
        }
        function duration(seconds) {
          const hours = Math.floor(seconds / 3600);
          const minutes = Math.floor(seconds % 3600 / 60);
          const remainder = seconds % 60;
          return [hours && hours + ' ч', minutes && minutes + ' мин', remainder && remainder + ' с']
            .filter(Boolean).join(' ') || '0 ч';
        }
        function heading(row, text, scope) {
          const cell = document.createElement('th');
          cell.scope = scope;
          cell.textContent = text;
          row.append(cell);
          return cell;
        }
        function reportDates() {
          const now = new Date();
          const count = Number(config.count);
          let start, end;
          if (config.unit === 'month') {
            start = new Date(now.getFullYear(), now.getMonth() + (offset - 1) * count + 1, 1);
            end = new Date(start.getFullYear(), start.getMonth() + count, 1);
          } else {
            const delta = (now.getDay() - Number(config.firstDay) + 7) % 7;
            start = shifted(now, -delta + ((offset - 1) * count + 1) * 7);
            end = shifted(start, count * 7);
          }
          if (!Number.isSafeInteger(count) || count < 1 || !Number.isFinite(end.getTime()))
            throw Error('Некорректная длительность периода');
          const dates = [];
          for (let d = start; d < end; d = shifted(d, 1)) dates.push(iso(d));
          return {start, end, dates};
        }
        const popup = document.createElement('div');
        popup.className = 'wt-breakdown';
        popup.hidden = true;
        popup.setAttribute('role','group');
        root.append(popup);
        let activeButton, closeTimer;
        function closeBreakdown() {
          clearTimeout(closeTimer);
          popup.hidden = true;
          if (activeButton) activeButton.setAttribute('aria-expanded','false');
          activeButton = null;
        }
        function scheduleClose() {
          clearTimeout(closeTimer);
          closeTimer = setTimeout(() => {
            if (!popup.matches(':hover') && !popup.contains(document.activeElement)) closeBreakdown();
          }, 240);
        }
        popup.onmouseenter = () => clearTimeout(closeTimer);
        popup.onmouseleave = scheduleClose;
        popup.onfocusout = event => {
          if (!popup.contains(event.relatedTarget)) closeBreakdown();
        };
        popup.onkeydown = event => {
          if (event.key === 'Escape' && activeButton) {
            activeButton.focus();
            closeBreakdown();
          }
        };
        root.querySelector('.wt-scroll').addEventListener('scroll',closeBreakdown);
        function addDayButton(cell, issues, total, label) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'wt-day';
          button.textContent = duration(total);
          button.setAttribute('aria-label',label+' · '+duration(total)+' · Задачи');
          button.setAttribute('aria-expanded','false');
          cell.append(button);
          function open() {
            clearTimeout(closeTimer);
            if (activeButton === button) return;
            closeBreakdown();
            activeButton = button;
            button.setAttribute('aria-expanded','true');
            popup.replaceChildren();
            popup.setAttribute('aria-label',label);
            for (const [key,issue] of issues) {
              const line = document.createElement('div');
              const link = document.createElement('a');
              link.href = contextPath()+'/browse/'+encodeURIComponent(key);
              link.textContent = key;
              link.title = issue.summary;
              line.append(link,' · '+duration(issue.seconds));
              popup.append(line);
            }
            const close = document.createElement('button');
            close.type = 'button';
            close.className = 'wt-dismiss';
            close.setAttribute('aria-label','Закрыть детализацию');
            close.textContent = '×';
            close.onclick = () => { button.focus(); closeBreakdown(); };
            popup.append(close);
            popup.hidden = false;
            const rect = button.getBoundingClientRect();
            const top = rect.bottom + popup.offsetHeight <= window.innerHeight ?
              rect.bottom : Math.max(0,rect.top-popup.offsetHeight);
            popup.style.top = top+'px';
            popup.style.left = Math.max(0,Math.min(rect.left,window.innerWidth-popup.offsetWidth))+'px';
          }
          cell.onmouseenter = open;
          cell.onmouseleave = scheduleClose;
          button.onfocus = open;
          button.onblur = event => { if (!popup.contains(event.relatedTarget)) scheduleClose(); };
          button.onclick = () => { open(); popup.querySelector('a').focus(); };
          button.onkeydown = event => {
            if (event.key === 'Escape') closeBreakdown();
          };
        }
        function showReport(people, dates) {
          stage.classList.toggle('wt-compact',people.length === 0);
          if (!people.length) {
            table.hidden = true;
            return;
          }
          for (const section of [table.tHead, table.tBodies[0], table.tFoot]) section.replaceChildren();
          const header = table.tHead.insertRow(), footer = table.tFoot.insertRow();
          heading(header, 'ФИО сотрудника', 'col');
          heading(footer, 'Итого', 'row');
          const visible = dates.filter(date => {
            const weekday = new Date(date+'T12:00:00').getDay();
            return weekday !== 0 && weekday !== 6 || people.some(p => p.days.has(date));
          });
          const totals = new Map(visible.map(date => [date,0]));
          for (const date of visible) {
            const cell = heading(header, labels[new Date(date+'T12:00:00').getDay()], 'col');
            const stamp = document.createElement('small');
            stamp.textContent = date.slice(8)+'.'+date.slice(5,7);
            cell.append(stamp);
          }
          heading(header, 'Итого', 'col');
          for (const person of people.sort((a,b) => a.name.localeCompare(b.name,'ru'))) {
            const row = table.tBodies[0].insertRow();
            heading(row, person.name, 'row');
            let sum = 0;
            for (const date of visible) {
              const cell = row.insertCell();
              const issues = person.days.get(date);
              if (!issues) { cell.textContent = '—'; continue; }
              const total = [...issues.values()].reduce((seconds, issue) => seconds + issue.seconds, 0);
              sum += total;
              totals.set(date, totals.get(date) + total);
              addDayButton(cell, issues, total, person.name+' · '+date);
            }
            row.insertCell().textContent = duration(sum);
          }
          for (const seconds of totals.values()) footer.insertCell().textContent = duration(seconds);
          footer.insertCell().textContent = duration([...totals.values()].reduce((a,b)=>a+b,0));
          displayedPeriod = dates[0]+' — '+dates[dates.length-1];
          table.hidden = false;
        }
        // Keep completed results local to this gadget and this viewer's page.
        const directory = new Map();
        const reports = new Map();
        let cacheExpires = 0;
        function resetCache() {
          directory.clear();
          reports.clear();
          cacheExpires = Date.now() + 60000;
        }
        let displayedPeriod = '';
        let controller;
        let ready = false;
        let startTimer;
        function scheduleStart() {
          startTimer = window.setTimeout(() => {
            ready = true;
            render();
          }, 0);
        }
        this.disposeReport = () => {
          window.removeEventListener('load', scheduleStart);
          window.clearTimeout(startTimer);
          disposed = true;
          generation++;
          controller?.abort();
          observer?.disconnect();
          if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
          closeBreakdown();
        };
        async function render() {
          if (disposed || !ready) return;
          controller?.abort();
          controller = new AbortController();
          const signal = controller.signal;
          if (Date.now() >= cacheExpires) resetCache();
          async function read(path, params) {
            if (signal.aborted) throw new DOMException('Aborted','AbortError');
            const key = JSON.stringify([path,params]);
            if (directory.has(key)) return directory.get(key);
            const value = await api(path,params,signal);
            if (!signal.aborted) {
              if (directory.size >= 2000) directory.delete(directory.keys().next().value);
              directory.set(key,value);
            }
            return value;
          }
          const id = ++generation;
          closeBreakdown();
          loading('Собираю для вас актуальные данные…');
          try {
            const {start,end,dates} = reportDates();
            const period = dates[0]+'/'+dates[dates.length-1];
            const previous = reports.get(period);
            if (previous) {
              statusLine.textContent = previous.status;
              showReport(previous.people, dates);
              requestResize();
              return;
            }
            if (!table.hidden) statusLine.textContent = displayedPeriod+' · Обновление…';
            const groups = split(config.groups), excluded = split(config.excluded);
            const projects = split(config.projects), people = new Map(), selected = new Set();
            const roles = new Map(), memberships = new Map();
            function person(user) {
              if (!people.has(user.key)) people.set(user.key,{name:user.displayName || user.name, days:new Map()});
              return people.get(user.key);
            }
            async function userGroups(author) {
              if (!memberships.has(author.key)) {
                const user = await read('user',{key:author.key,expand:'groups'});
                if (!Array.isArray(user.groups?.items) || user.groups.size > user.groups.items.length)
                  throw Error('Jira не вернула полный список групп для '+author.name);
                memberships.set(author.key,new Set(user.groups.items.map(g=>g.name)));
              }
              return memberships.get(author.key);
            }
            const explicit = split(config.employee);
            const users = [];
            const missing = [];
            for (const username of explicit) {
              try {
                users.push(await read('user',{username}));
              } catch (error) {
                if (error.status !== 404) throw error;
                missing.push(username);
              }
            }
            if (explicit.length && !users.length && !groups.length && !config.role)
              throw Error('Не найдены пользователи: '+missing.join(', '));
            if (!users.length && !groups.length && !config.role && !config.filter && !projects.length)
              users.push(await read('myself'));
            for (const user of users) {
              selected.add(user.key);
              if (excluded.length) {
                const membership = await userGroups(user);
                if (excluded.some(g => membership.has(g))) continue;
              }
              person(user);
            }
            if (config.role && !projects.length) throw Error('Для роли укажите ключ проекта');
            if (config.role) for (const project of projects) {
              const base = 'project/'+encodeURIComponent(project)+'/role';
              const list = await read(base);
              const roleUrl = list[config.role];
              if (typeof roleUrl !== 'string') throw Error('В проекте '+project+' нет роли '+config.role);
              const role = await read(base+'/'+encodeURIComponent(roleUrl.split('/').pop()));
              roles.set(project.toUpperCase(),{
                users:new Set(role.actors.filter(a=>a.type==='atlassian-user-role-actor').map(a=>a.name)),
                groups:role.actors.filter(a=>a.type==='atlassian-group-role-actor').map(a=>a.name)
              });
            }
            const clauses = ['worklogDate >= "'+iso(shifted(start,-1))+'"','worklogDate < "'+iso(shifted(end,1))+'"'];
            if (projects.length) clauses.push('project in ('+projects.map(v=>JSON.stringify(v)).join(',')+')');
            if (config.filter) clauses.push('filter = '+JSON.stringify(config.filter));
            if (users.length && !groups.length && !config.role)
              clauses.push('worklogAuthor in ('+users.map(u=>JSON.stringify(u.name)).join(',')+')');
            const anyAuthor = !users.length && !groups.length && !config.role;
            const dateSet = new Set(dates);
            await pages('search',{jql:clauses.join(' AND ')+' ORDER BY key',fields:'summary,project'},'issues',id,signal,issue =>
              pages('issue/'+encodeURIComponent(issue.key)+'/worklog',{},'worklogs',id,signal,async log => {
                const date = log.started.slice(0,10), author = log.author;
                if (!author || !dateSet.has(date)) return;
                const role = roles.get(issue.fields.project?.key.toUpperCase());
                const direct = anyAuthor || selected.has(author.key) || role?.users.has(author.name);
                if (!direct && !groups.length && !role?.groups.length) return;
                const needed = excluded.length || (!direct && (groups.length || role?.groups.length));
                const membership = needed ? await userGroups(author) : new Set();
                if (excluded.some(g=>membership.has(g))) return;
                if (!direct && !groups.some(g=>membership.has(g)) && !role?.groups.some(g=>membership.has(g))) return;
                const days = person(author).days;
                if (!days.has(date)) days.set(date,new Map());
                const issues = days.get(date);
                if (!issues.has(issue.key)) issues.set(issue.key,{summary:issue.fields.summary,seconds:0});
                issues.get(issue.key).seconds += log.timeSpentSeconds;
              }), (processed,total) => {
                if (total > 1000) {
                  message.textContent = 'Спешу изо всех сил! Задач в выборке: '+total+
                    '. Проверено: '+processed+'.';
                }
              });
            if (id !== generation) return;
            statusLine.textContent = dates[0]+' — '+dates[dates.length-1]+(people.size?'':' · Нет списаний')
              +(missing.length?' · Не найдены пользователи: '+missing.join(', '):'');
            const rows = [...people.values()];
            showReport(rows,dates);
            if (reports.size >= 3) reports.delete(reports.keys().next().value);
            reports.set(period,{people:rows,status:statusLine.textContent});
          } catch (error) {
            if (id === generation) {
              table.hidden = true;
              stage.classList.add('wt-compact');
              statusLine.textContent = 'Не удалось получить списания. '+error.message;
            }
          } finally {
            if (id === generation) {
              viewport.setAttribute('aria-busy','false');
              loader.hidden = true;
            }
          }
          requestResize();
        }
        form.onsubmit = event => {
          event.preventDefault();
          if (!API.isEditable()) return;
          const values = Object.fromEntries(new FormData(form));
          for (const key of Object.keys(config)) config[key] = values[key].trim();
          resetCache();
          offset = 0;
          API.setTitle(config.title || defaults.title);
          API.savePreferences({...config,isConfigured:true});
          details.open = false;
          render();
        };
        API.setTitle(config.title || defaults.title);
        root.querySelector('.wt-prev').onclick = ()=>{offset--;render()};
        root.querySelector('.wt-next').onclick = ()=>{offset++;render()};
        root.querySelector('.wt-today').onclick = ()=>{offset=0;render()};
        loading('Готовлю отчёт. Жду загрузки страницы…');
        if (document.readyState === 'complete') scheduleStart();
        else window.addEventListener('load',scheduleStart,{once:true});
    };

    WeeklyTimesheet.prototype.renderEdit = function (context, preferences) {
        this.editing = true;
        this.render(context, preferences);
        this.editing = false;
    };
    return WeeklyTimesheet;
});
