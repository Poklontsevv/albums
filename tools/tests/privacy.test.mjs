// Rights checked with the actual function in the migrations. No remote DB.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

test('only the author and enabled collaborators can open a shared draft', async () => {
  const db = new PGlite();
  const id = suffix => '11111111-1111-4111-8111-11111111111' + suffix;
  const [album,owner,editor,friend,blocked,stranger,excluded] = [0,1,2,3,4,5,6].map(id);
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create table albums(id uuid,author_id uuid,is_event boolean,visibility text,published_at timestamp,hidden_at timestamp,moderation_status text);
      create table profiles(id uuid,deleted_at timestamp);
      create table album_collaborators(album_id uuid,user_id uuid);
      create table album_exceptions(album_id uuid,user_id uuid);
      create function is_blocked_between(uuid,uuid) returns boolean language sql as $$select coalesce($2='${blocked}',false)$$;
      create function is_banned(uuid) returns boolean language sql as $$select false$$;
      create function are_friends(uuid,uuid) returns boolean language sql as $$select $2 in ('${editor}','${friend}','${excluded}')$$;
      insert into albums values ('${album}','${owner}',false,'friends',null,null,'approved');
      insert into album_collaborators values ('${album}','${editor}'),('${album}','${blocked}');
      insert into album_exceptions values ('${album}','${excluded}');
    `);
    const rules = await readFile(new URL('../../supabase/migrations/028_private_means_author_only.sql',import.meta.url),'utf8');
    await db.exec(rules);
    const viewers = [owner,editor,friend,blocked,stranger,excluded,null];
    async function audience(expected) {
      const visible = [];
      for (const v of viewers) {
        const result = await db.query('select can_view_album($1::uuid,$2::uuid) as shown',[album,v]);
        if (result.rows[0].shown) visible.push(v);
      }
      assert.deepEqual(visible, expected);
    }
    await audience([owner,editor]);
    await db.exec("update albums set published_at=now()");
    await audience([owner,editor,friend]);
    await db.exec("update albums set visibility='private'");
    await audience([owner]);
    await db.exec("update albums set is_event=true");
    await audience([owner,editor]);
    await db.exec("update albums set is_event=false,visibility='public'");
    await audience([owner,editor,friend,stranger,excluded,null]);
    await db.exec("update albums set moderation_status='rejected'");
    await audience([owner,editor]);
    await db.exec("delete from album_collaborators");
    await audience([owner]);
  } finally {
    await db.close();
  }
});
