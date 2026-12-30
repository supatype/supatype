# Pin matches packages/cli/releases/deno/VERSION (CDN mirror uses the same).
FROM denoland/deno:debian-2.9.8

WORKDIR /app
COPY --chmod=0644 LICENSE /LICENSE
# Every .ts beside main.ts, not a list of them.
#
# `COPY deno.json main.ts ./` left out the modules main.ts imports, so the image exited at once
# with `Module not found "file:///app/invocation.ts"` and the gateway answered 502 on every
# invocation. #10 fixed that by naming invocation.ts and logging.ts explicitly, which works today
# and breaks again the next time this file is split: naming the modules is the same mistake with a
# longer list, and the split is what caused it the first time.
COPY deno.json *.ts ./

# The assertion, next to the thing it asserts.
#
# A missing module now fails the image build, on every runner that builds it, release included.
# Without it the only thing standing between a broken COPY and a shipped image is a live-stack job
# that runs on dispatch and schedule only, and the failure surfaces as a container that exits at
# start with the gateway answering 502. That is how the broken image reached the registry.
RUN deno check main.ts isolate-host.ts read-denials.ts snapshot-env.ts

# A path through a link to a directory nearer the root, and back up, gets around --deny-read
# (read-denials.ts). These two are the base image's only such links, and nothing here uses them. The
# variable has entrypoint.sh remove the one the container is started with.
RUN rm /var/run /var/spool/mail
ENV SUPATYPE_WORKER_IMAGE=1

ENV PORT=8001
EXPOSE 8001

# FUNCTIONS_HEAP_MB becomes --v8-flags=--max-old-space-size (entrypoint.sh); unset means no cap.
COPY --chmod=0755 entrypoint.sh /app/entrypoint.sh
CMD ["/app/entrypoint.sh"]
