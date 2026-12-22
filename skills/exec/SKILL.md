---
name: exec
description: Run ABAP code on the session's ABAP destination and show its output, by staging it in a $TMP console class (IF_OO_ADT_CLASSRUN) and running that with mcp__abap__run.
when_to_use: The user wants to run or execute ABAP, try a snippet, call a method, run a SELECT, or check a value on the live system, without writing a report or a transport. "run this ABAP", "execute this on A4H", "what does this return in the system".
---

# Run ABAP on the destination

- The code runs on the session's destination (the `abapSession` block). If none
  is bound, ask the user to name one.
- The code really runs. If it changes anything (database, `COMMIT WORK`, locks,
  RFCs, jobs), say what it changes and get the user's explicit OK first.

## The class

This session is `${CLAUDE_SESSION_ID}`. Your class is `ZCL_AEXEC_<TOKEN>`, where
`<TOKEN>` is the first 20 hex digits of that ID without dashes, in uppercase
(`a143a68e-10c1-44c0-…` gives `ZCL_AEXEC_A143A68E10C144C08887`).

Use the class named here, even if the conversation mentions another
`ZCL_AEXEC_*` class: a forked conversation carries its parent's class, and that
class belongs to the parent session.

The name is unique to this session, so a class with it is yours. If Write refuses
because the class exists (the same system under another client or language, or
an earlier part of this session), Read it, then Edit.

## First run

1. Write `abap:$TMP/zcl_aexec_<token>.clas.abap` with the template, the code
   between the markers.
2. Fix syntax errors the save reports with Edit.
3. Activate with adt-dev's `abap_object_activate` and the URI Write reported.
   The run executes the active version only.
4. Show the code between the markers in your message.
5. `mcp__abap__run` with that URI.
6. Show the output. A failed run is a failure: report it, don't rerun it
   automatically.

## Later runs

Edit the lines between the markers (Write counted the class as shown), activate,
show the code, run. If Edit says the source changed since you saw it, Read the
class first.

After the `abapSession` block names a new destination, start again at First
run: URIs of the previous destination are refused.

## Template

```abap
"! <p class="shorttext synchronized">abap-exec scratch</p>
CLASS zcl_aexec_<token> DEFINITION PUBLIC FINAL CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES if_oo_adt_classrun.
ENDCLASS.

CLASS zcl_aexec_<token> IMPLEMENTATION.
  METHOD if_oo_adt_classrun~main.
    " >>> exec
    out->write( |{ sy-sysid }/{ sy-mandt } { sy-uname }| ).
    " <<< exec
  ENDMETHOD.
ENDCLASS.
```

## Output

- `out->write( … )` takes scalars, structures and internal tables, any number of
  times; `out->write( data = lt_rows name = 'rows' )` labels a value.
- Output is cut at 32 KiB: for a large table write `lines( )` and a few rows.

## Afterwards

The class stays in `$TMP`. Name it in your last message, with each destination
it was created on, so the user can delete it.
