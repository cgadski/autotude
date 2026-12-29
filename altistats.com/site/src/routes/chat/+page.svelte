<script lang="ts">
    export let data;
    import { onMount } from "svelte";
    import SiteHeader from "$lib/SiteHeader.svelte";
    import { formatDatetime } from "$lib";

    // Unlisted admin route: not in the nav, no auth.

    const aroundHref = (ts: number) => `/chat?around=${ts}`;

    const pageHref = (cursor: string, dir: "before" | "after") =>
        `/chat?${new URLSearchParams({
            ...(data.q ? { q: data.q } : {}),
            [dir]: cursor,
        })}`;

    $: olderHref = data.olderCursor ? pageHref(data.olderCursor, "before") : null;
    $: newerHref = data.newerCursor ? pageHref(data.newerCursor, "after") : null;

    onMount(() => {
        if (data.around !== null) {
            document
                .querySelector("tr.target")
                ?.scrollIntoView({ block: "center" });
        } else {
            window.scrollTo(0, document.body.scrollHeight);
        }
    });
</script>

<SiteHeader navPage={null} />

<section>
    <form method="GET" action="/chat" class="row g-2 mb-3">
        <div class="col-12 col-md-auto">
            <input
                class="form-control"
                type="search"
                name="q"
                value={data.q}
                placeholder="Search messages or handles&hellip;"
            />
        </div>
        <div class="col-auto">
            <button class="btn btn-primary" type="submit">Search</button>
            {#if data.q}
                <a class="btn btn-outline-secondary" href="/chat">Clear</a>
            {/if}
        </div>
    </form>

    {#if data.rows.length === 0}
        <p>No messages found.</p>
    {:else}
        <table class="table table-sm align-middle chat-table">
            <thead>
                <tr>
                    <th class="text-nowrap">Time</th>
                    <th>Handle</th>
                    <th>Message</th>
                    <th>Map</th>
                    <th></th>
                </tr>
            </thead>
            <tbody>
                {#each data.rows as row}
                    <tr class:target={data.around !== null && row.ts === data.around}>
                        <td class="small c-time">
                            <a
                                href={aroundHref(row.ts)}
                                title="Messages around this time">{formatDatetime(row.ts)}</a
                            >
                        </td>
                        <td class="c-handle">{row.handle}</td>
                        <td class="c-msg">{row.message}</td>
                        <td class="small text-muted c-map">{row.map}</td>
                        <td class="small c-game">
                            {#if row.series_key != null}
                                <a href="/game/{row.stem}" title={row.series_name}
                                    >game</a
                                >
                            {/if}
                        </td>
                    </tr>
                {/each}
            </tbody>
        </table>
    {/if}

    <div class="d-flex gap-2 mt-3">
        {#if olderHref}
            <a class="btn btn-outline-primary" href={olderHref}>Older</a>
        {/if}
        {#if newerHref}
            <a class="btn btn-outline-primary" href={newerHref}>Newer</a>
        {/if}
    </div>
</section>

<style>
    tr.target {
        --bs-table-bg: #fff3cd;
        background-color: #fff3cd;
    }

    /* text-nowrap is !important in Bootstrap, so wrapping is set per breakpoint */
    @media (min-width: 768px) {
        .chat-table td.c-time,
        .chat-table td.c-handle,
        .chat-table td.c-map,
        .chat-table td.c-game {
            white-space: nowrap;
        }
    }

    /* narrow screens: rows become stacked cards, message full-width below */
    @media (max-width: 767.98px) {
        .chat-table thead {
            display: none;
        }
        .chat-table,
        .chat-table tbody {
            display: block;
            width: 100%;
        }
        .chat-table tr {
            display: flex;
            flex-wrap: wrap;
            align-items: baseline;
            column-gap: 0.5rem;
            padding: 0.4rem 0.25rem;
            border-bottom: 1px solid var(--bs-border-color, #dee2e6);
        }
        .chat-table td {
            display: block;
            border: none;
            padding: 0;
            white-space: normal;
        }
        .chat-table td.c-time {
            order: 1;
            white-space: nowrap;
        }
        .chat-table td.c-handle {
            order: 2;
            font-weight: 600;
        }
        .chat-table td.c-map {
            order: 3;
            margin-left: auto;
        }
        .chat-table td.c-game {
            order: 4;
        }
        .chat-table td.c-msg {
            order: 5;
            flex-basis: 100%;
            padding-top: 0.1rem;
        }
    }
</style>
