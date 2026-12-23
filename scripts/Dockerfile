FROM python:3.12-slim

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY import_data.py ./

CMD ["python", "import_data.py", "/app/data/market_data.csv"]
