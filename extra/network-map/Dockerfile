FROM python:3.13-alpine
RUN pip install --no-cache-dir maxminddb==2.8.2
WORKDIR /app
COPY collector.py .
CMD ["python", "-u", "collector.py"]
