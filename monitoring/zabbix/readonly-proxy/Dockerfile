FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

COPY proxy.py /usr/local/bin/facein-monitoring-ro.py
RUN sed -i 's/\r$//' /usr/local/bin/facein-monitoring-ro.py \
    && chmod 0755 /usr/local/bin/facein-monitoring-ro.py

USER 65532:65532
EXPOSE 8000
CMD ["python", "/usr/local/bin/facein-monitoring-ro.py"]
